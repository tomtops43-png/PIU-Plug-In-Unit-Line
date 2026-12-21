# PIU-Plug-In-Unit-Line

เว็บสำหรับไลน์ประกอบ PIU (Plug-In Unit) ใช้บนมือถือ / แท็บเล็ต ที่สถานี ST.01–ST.08 (ST.08 = แพ็ค จุดสแกนเดียวของไลน์)
Line web for the PIU (Plug-In Unit) assembly line — GitHub Pages + Google Apps Script.

**Phase 1**

- ภาพรวมไลน์ (line overview): สถานะแต่ละสถานี, KPI (Input / Output / NG / FPY / Readiness), live feed
- OWS viewer TH/EN — เปิด Rev ล่าสุดจากชีต `DocIndex` (ไฟล์อยู่ใน Google Drive)
- Daily check sheet ต่อกะ และ First Piece ต่อรุ่น/สถานี (ตัดสิน OK/NG อัตโนมัติ + ตรวจซ้ำฝั่งเซิร์ฟเวอร์)
- Serial / QR traceability: งานไหนผ่านสถานีไหน ใคร เมื่อไร, เตือนข้ามสถานี/สแกนซ้ำ
- แผน vs ผลผลิตรายชั่วโมง, NG / ซ่อม + Pareto, Andon / หยุดไลน์ (จับเวลา), รายงานรายวัน + Export CSV / พิมพ์, คลังเอกสาร
- Offline queue (localStorage) ส่งอัตโนมัติเมื่อกลับมาออนไลน์, PWA ติดตั้งบนหน้าจอแท็บเล็ตได้
- โหมด DEMO เมื่อยังไม่ใส่ URL ของ Apps Script (ข้อมูลตัวอย่าง ไม่ใช่สเปคจริง)

## โครงสร้าง

```
index.html                หน้าเว็บ (single page)
assets/css/app.css        ธีม (มืด/สว่าง)
assets/js/config.js       ตั้งค่า: API_URL, รุ่น, สถานี, กะ
assets/js/api.js          เรียก Apps Script + คิวออฟไลน์ + DEMO backend
assets/js/app.js          UI
sw.js, manifest.webmanifest  PWA / ใช้งานออฟไลน์
gas/Code.gs               Google Apps Script (doGet / doPost)
gas/appsscript.json       Manifest ของ Apps Script (Asia/Bangkok)
docs/SETUP_TH.md          คู่มือติดตั้ง
```

## ติดตั้ง

ดู [docs/SETUP_TH.md](docs/SETUP_TH.md)

## ข้อมูลลูกค้า

repo นี้เป็น **Public** — ห้าม commit OWS, First Piece, สเปค หรือไฟล์ Excel/PDF ของลูกค้า
ข้อมูลจริงอยู่ใน Google Sheet (`Master`, `DocIndex`) และ Google Drive เท่านั้น (`.gitignore` กันไฟล์ xlsx/pdf/csv ไว้แล้ว)

## หน้าจอ (โหมด DEMO)

| ไลน์ผลิต | แผน / ผลผลิต |
|---|---|
| ![line](docs/screenshots/line.jpg) | ![plan](docs/screenshots/plan.jpg) |
| **NG / ซ่อม** | **Andon / หยุดไลน์** |
| ![ng](docs/screenshots/ng.jpg) | ![andon](docs/screenshots/andon.jpg) |
| **สแกน Serial** | **รายงาน** |
| ![scan](docs/screenshots/scan.jpg) | ![report](docs/screenshots/report.jpg) |
