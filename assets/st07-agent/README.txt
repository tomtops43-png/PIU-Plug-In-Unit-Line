PIU ST.07 Test Log Agent
========================
TH: โปรแกรมนี้อ่านไฟล์ Log (yyyyMMdd.csv) ของเครื่องเทส ST.07 แล้วส่งผลเทสใหม่เข้าเว็บ PIU Line เองทุก 1 นาที
- อ่านอย่างเดียว ไม่แก้ ไม่ย้าย ไม่ลบไฟล์ Log และไม่ยุ่งกับโปรแกรมเครื่องเทส
- ไม่ต้องใช้สิทธิ์ผู้ดูแลเครื่อง (Administrator)
- เน็ตหลุดได้ เมื่อเน็ตกลับมาจะส่งส่วนที่ค้างให้เอง
- ติดตั้ง: ดับเบิลคลิก SETUP    ถอน: เปิดโฟลเดอร์ files แล้วดับเบิลคลิก UNINSTALL
- ตรวจหลังติดตั้ง: เทส 1 ครั้ง แล้วเปิดไฟล์ Log ของวันนี้ ต้องมีผลเทสใหม่เพิ่มตามปกติ
- ห้ามส่งไฟล์ config.json ให้คนอื่น เพราะมีรหัสของไลน์อยู่ข้างใน

EN: Reads the daily CSV logs of the ST.07 tester (read-only) and sends new test results to the PIU Line web app every minute.
- Never changes, moves or deletes a log file. Does not touch the tester program.
- No administrator rights. Files are in %LOCALAPPDATA%\PIU_ST07, Windows task "PIU ST07 Test Log".
- Network: outgoing HTTPS (443) to script.google.com and script.googleusercontent.com only.
- Data sent: the lines of the CSV files, the names of the newest files in the log folder, the log of this program and the name of this PC.
- Check after setup: run one test, then open today's log. The new result must be there as usual.
- Turn off: double click UNINSTALL in the folder "files". The log files stay as they are.
- Keep config.json private: it holds the key of this line.
