# quiz-grader

## วิธีใช้

1. ติดตั้ง dependencies:
   ```
   npm install
   ```

2. เปลี่ยนชื่อไฟล์ `.env.example` เป็น `.env`
   แล้วเปิดไฟล์ `.env` วาง API key ของคุณแทนที่ `วางAPIkeyของคุณตรงนี้`

3. รันเซิร์ฟเวอร์:
   ```
   node server.js
   ```
   ถ้าขึ้นว่า "Server กำลังทำงานที่ http://localhost:3000" แปลว่าสำเร็จ

4. ทดสอบ (เปิด Terminal อีกหน้าต่าง แล้วรันคำสั่งนี้):
   ```
   curl -X POST http://localhost:3000/api/grade -H "Content-Type: application/json" -d "{\"question\":\"กฎของโอห์มคืออะไร\",\"answerKey\":\"V=IR แรงดันเท่ากับกระแสคูณความต้านทาน\",\"studentAnswer\":\"แรงดันไฟฟ้าเท่ากับกระแสคูณความต้านทาน\"}"
   ```
