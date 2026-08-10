require('dotenv').config();
const express = require('express');
const multer = require('multer');
const { PDFParse } = require('pdf-parse');
const OpenAI = require('openai');
const nodeFetch = require('node-fetch');
const { GoogleGenAI } = require('@google/genai');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();

// log ทุก request ที่เข้ามา + เวลาที่ใช้ ให้เห็นใน Render Logs ว่าตอนนี้กำลังทำอะไรอยู่
// ต้องอยู่ก่อน express.static เสมอ ไม่งั้น request ไฟล์หน้าเว็บจะไม่ถูก log (จบที่ static ไปก่อนถึงตรงนี้)
app.use((req, res, next) => {
  const start = Date.now();
  console.log(`→ ${req.method} ${req.path}`);
  res.on('finish', () => {
    console.log(`← ${req.method} ${req.path} ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

app.use(express.json());
app.use(express.static('public'));

const upload = multer({ storage: multer.memoryStorage() });
// ออกโจทย์ (งานหนัก ไม่บ่อย) ใช้ Gemini — ตรวจคำตอบ (งานเบา บ่อยมาก) ใช้ Kimi ฟรีผ่าน TokenRouter
// เพื่อประหยัดโควต้าฟรีของ Gemini ให้ใช้ได้นานขึ้น
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
// ใช้ node-fetch แทน fetch built-in ของ Node เพราะ fetch built-in ค้างไม่ตอบกับเซิร์ฟเวอร์ของ TokenRouter
const kimi = new OpenAI({ apiKey: process.env.TOKENROUTER_API_KEY, baseURL: 'https://api.tokenrouter.com/v1', fetch: nodeFetch });

// ---------- เก็บ log คำถามที่แต่ละคนเคยถูกถามไปแล้ว (กันออกโจทย์ซ้ำเมื่อทำไฟล์เดิมซ้ำ) ----------
const LOG_FILE = path.join(__dirname, 'used-questions.json');

function loadUsedQuestions() {
  try {
    return JSON.parse(fs.readFileSync(LOG_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function saveUsedQuestions(log) {
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2));
}

function hashFile(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// ---------- endpoint 1: อัปโหลดสไลด์ (PDF) แล้วให้ AI ออกโจทย์ ----------
app.post('/api/generate-questions', upload.single('slide'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'ต้องแนบไฟล์ PDF มาด้วย (field name: slide)' });
  }

  const numQuestions = parseInt(req.body.numQuestions) || 10;
  const studentName = (req.body.studentName || '').trim();

  if (!studentName) {
    return res.status(400).json({ error: 'ต้องระบุชื่อผู้ใช้ (studentName) มาด้วย' });
  }

  try {
    const parser = new PDFParse({ data: req.file.buffer });
    const pdfData = await parser.getText();
    await parser.destroy();
    const slideText = pdfData.text.slice(0, 30000);

    // เช็คว่าคนนี้เคยทำไฟล์นี้ (เนื้อหาเดียวกัน) มาก่อนหรือเปล่า จะได้ไม่ออกคำถามซ้ำ
    const fileHash = hashFile(req.file.buffer);
    const usedLog = loadUsedQuestions();
    const previousQuestions = usedLog[fileHash]?.[studentName] || [];

    const avoidRepeatSection = previousQuestions.length > 0
      ? `\nคำถามต่อไปนี้เคยถูกถามกับนักเรียนคนนี้ไปแล้วจากสไลด์ชุดนี้ ห้ามออกคำถามซ้ำหรือคล้ายกันอีก ให้เลือกประเด็นอื่นในเนื้อหาที่ยังไม่เคยถามแทน เพื่อให้ครอบคลุมเนื้อหาทั้งไฟล์มากขึ้น:\n${previousQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n`
      : '';

    const prompt = `คุณเป็นอาจารย์ที่กำลังออกข้อสอบจากเนื้อหาสไลด์ต่อไปนี้

--- เนื้อหาสไลด์ ---
${slideText}
--- จบเนื้อหาสไลด์ ---
${avoidRepeatSection}
จงออกโจทย์แบบอัตนัย (ให้นักเรียนพิมพ์ตอบตามความเข้าใจ) จำนวน ${numQuestions} ข้อ จากเนื้อหาข้างต้น
โดยแต่ละข้อให้มี:
- question: คำถาม
- answerKey: แนวคำตอบที่ถูกต้อง ใช้สำหรับเทียบตรวจคำตอบนักเรียน (เขียนละเอียดพอที่จะใช้ตรวจได้)

ให้กระจายระดับความยาก ทั้งข้อที่ถามนิยาม/ความเข้าใจ และข้อที่ต้องคำนวณหรือประยุกต์ (ถ้าเนื้อหามีสูตร/ตัวอย่างการคำนวณ)

ตอบกลับเป็น JSON array เท่านั้น ห้ามมีข้อความอื่นนอกเหนือจาก JSON รูปแบบ:
[{"question": "...", "answerKey": "..."}, ...]`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    const text = response.text.replace(/```json|```/g, '').trim();
    const questions = JSON.parse(text);

    // บันทึกคำถามชุดนี้ลง log กันซ้ำในครั้งถัดไป
    usedLog[fileHash] = usedLog[fileHash] || {};
    usedLog[fileHash][studentName] = previousQuestions.concat(questions.map(q => q.question));
    saveUsedQuestions(usedLog);

    res.json({ questions });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'สร้างโจทย์ไม่สำเร็จ ลองใหม่อีกครั้ง' });
  }
});

// ---------- endpoint 2: ตรวจคำตอบนักเรียนเทียบกับ answerKey ----------
app.post('/api/grade', async (req, res) => {
  const { question, answerKey, studentAnswer } = req.body;

  if (!question || !answerKey || !studentAnswer) {
    return res.status(400).json({ error: 'ต้องส่ง question, answerKey, studentAnswer มาด้วย' });
  }

  const prompt = `คุณเป็นผู้ตรวจข้อสอบ ให้ตรวจคำตอบนักเรียนเทียบกับเฉลย
โจทย์: ${question}
เฉลย/เกณฑ์: ${answerKey}
คำตอบนักเรียน: ${studentAnswer}

ตอบกลับเป็น JSON เท่านั้น ห้ามมีข้อความอื่นนอกเหนือจาก JSON รูปแบบ:
{"correct": true/false, "score": ตัวเลข0-10, "feedback": "คำอธิบายสั้นๆ ว่าทำไมถูกหรือผิด"}`;

  try {
    const response = await kimi.chat.completions.create({
      model: 'moonshotai/kimi-k3-free',
      messages: [{ role: 'user', content: prompt }],
    });
    const text = response.choices[0].message.content.replace(/```json|```/g, '').trim();
    res.json(JSON.parse(text));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'ตรวจคำตอบไม่สำเร็จ ลองใหม่อีกครั้ง' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server กำลังทำงานที่ http://localhost:${PORT}`));
