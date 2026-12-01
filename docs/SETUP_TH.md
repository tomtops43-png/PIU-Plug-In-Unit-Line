# คู่มือติดตั้งเว็บไลน์ PIU (Phase 1)

ใช้เวลาประมาณ 20–30 นาที ทำครั้งเดียว

```
แท็บเล็ต ──► GitHub Pages (หน้าเว็บ) ──► Apps Script Web App ──► Google Sheets (ฐานข้อมูล)
                                                         └──► Google Drive (ไฟล์ OWS PDF)
```

> **สำคัญ:** repo นี้เป็น Public ห้าม commit ไฟล์ของลูกค้า (OWS, First Piece, สเปค) ลง repo
> ข้อมูลจริงทั้งหมดอยู่ใน Google Sheet และ Google Drive ของเราเท่านั้น

---

## ขั้นที่ 1 สร้างฐานข้อมูล Google Sheet

1. เปิด Google Drive แล้วอัปโหลดไฟล์ **`PIU_Line_Database.xlsx`** (ได้จากโปรเจกต์ ไม่ได้อยู่ใน repo)
2. คลิกขวาที่ไฟล์ > **Open with > Google Sheets** แล้วเลือก **File > Save as Google Sheets**
3. จะได้ชีต 6 แผ่น
   | ชีต | ใช้ทำอะไร |
   |---|---|
   | `Master` | รุ่น (MODEL), ชื่อสถานี (STATION), หัวข้อ Daily Check (DAILY), หัวข้อ First Piece (FP) พร้อมค่า Min/Max |
   | `DocIndex` | ลิงก์ OWS แยกรุ่น/สถานี/ภาษา/Rev (เติมอัตโนมัติในขั้นที่ 4) |
   | `Users` | รหัสพนักงานที่มีสิทธิ์บันทึก |
   | `DailyCheck`, `FirstPiece`, `Traceability` | ข้อมูลที่บันทึกจากแท็บเล็ต (ห้ามแก้หัวตาราง) |
4. ใส่รายชื่อพนักงานจริงในชีต `Users` (EmpID, Name, Role, Active = Y) แล้วลบแถวตัวอย่าง

> ถ้าอยากเริ่มจากชีตเปล่า ให้สร้าง Google Sheet ใหม่ แล้วรัน `setupSheets` ในขั้นที่ 2 ระบบจะสร้างหัวตารางให้

## ขั้นที่ 2 ติดตั้ง Apps Script

1. ในชีต ไปที่ **Extensions > Apps Script**
2. ลบโค้ดเดิม แล้ววางโค้ดทั้งหมดจากไฟล์ [`gas/Code.gs`](../gas/Code.gs)
3. ไปที่ **Project Settings (รูปเฟือง)** > ติ๊ก *Show "appsscript.json"* แล้ววางเนื้อหาจาก [`gas/appsscript.json`](../gas/appsscript.json) (ตั้งเวลาเป็น Asia/Bangkok)
4. กลับมาที่ Editor เลือกฟังก์ชัน **`setupSheets`** แล้วกด **Run** (ครั้งแรกจะขอสิทธิ์ ให้กด Allow)
5. เลือกฟังก์ชัน **`initToken`** แล้วกด **Run** เปิด **Execution log** จะเห็น `API_TOKEN = xxxxxxxx` ให้จดไว้

## ขั้นที่ 3 Deploy เป็น Web App

1. กด **Deploy > New deployment** > เลือกชนิด **Web app**
2. ตั้งค่า
   - Execute as: **Me**
   - Who has access: **Anyone**
3. กด **Deploy** แล้วคัดลอก **Web app URL** (ลงท้ายด้วย `/exec`)

> ทุกครั้งที่แก้ Code.gs ต้องกด **Deploy > Manage deployments > แก้ไข (ดินสอ) > Version: New version > Deploy** URL เดิมจะใช้ต่อได้

## ขั้นที่ 4 อัปโหลด OWS และเติม DocIndex อัตโนมัติ

1. สร้างโฟลเดอร์ใน Google Drive เช่น `PIU OWS (Line Web)`
2. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์ **`OWS_for_Drive`** (OWS แยกสถานีละไฟล์ ชื่อแบบ `OWS_<รุ่น>_<ST.0x>_<TH|EN>_<Rev>.pdf`)
3. คัดลอก ID ของโฟลเดอร์จาก URL (ส่วนหลัง `/folders/`)
4. ใน Apps Script > **Project Settings > Script Properties** เพิ่ม `OWS_FOLDER_ID` = ID ที่คัดลอกมา
5. รันฟังก์ชัน **`syncDocIndex`** ชีต `DocIndex` จะมีลิงก์ครบทุกรุ่น/สถานี/ภาษา

> `syncDocIndex` จะตั้งไฟล์เป็น "ทุกคนที่มีลิงก์ดูได้" เพื่อให้แท็บเล็ตที่ไม่ได้ล็อกอิน Google เปิดได้
> ถ้าแท็บเล็ตทุกเครื่องล็อกอินบัญชีบริษัทอยู่แล้ว แก้ `SHARE_LINK = false` ในโค้ดได้
>
> **ออก Rev ใหม่:** อัปโหลดไฟล์ชื่อ `..._Rev1.pdf` แล้วรัน `syncDocIndex` อีกครั้ง หน้าเว็บจะเปิด Rev ใหม่สุดให้เอง
> (หรือใส่ Active = N ที่แถวเก่าเพื่อซ่อน)

## ขั้นที่ 5 ตั้งค่าแท็บเล็ต

1. เปิดเว็บ `https://tomtops43-png.github.io/PIU-Plug-In-Unit-Line/`
2. กดรูปเฟือง (ตั้งค่า) > วาง **Web app URL** และ **Token** > กด **ทดสอบการเชื่อมต่อ** > **บันทึก**
3. ใน Chrome กดเมนู > **Add to Home screen** จะได้ไอคอนเปิดแบบเต็มจอ
4. ทำซ้ำกับแท็บเล็ตทุกสถานี

> หรือใส่ URL ไว้ใน `assets/js/config.js` (ช่อง `API_URL`) ทีเดียวทุกเครื่อง แต่ **ห้ามใส่ Token ในไฟล์** เพราะ repo เป็น Public

## เปิด GitHub Pages (ครั้งเดียว)

GitHub repo > **Settings > Pages** > Source: **Deploy from a branch** > Branch: **main** / **(root)** > Save

---

## การใช้งานหน้างาน

| หน้า | ทำอะไร |
|---|---|
| ภาพรวมไลน์ | เลือกรุ่น ดูสถานะ ST.01→ST.07 (เขียว = Daily + First Piece ครบ, ส้ม = ยังไม่ครบ, แดง = พบ NG), KPI, Live feed, ค้นประวัติ Serial |
| OWS | เปิด OWS Rev ล่าสุดของรุ่น/สถานี สลับ ไทย/English |
| Daily Check | ใบตรวจเช็คประจำวัน 18 ข้อ ต่อกะ (กะเช้า/กะดึก) ข้อที่ NG ต้องระบุอาการ |
| First Piece | ตรวจชิ้นงานแรกตามหัวข้อใน Master ค่า Torque/ผลทดสอบตัดสิน OK/NG อัตโนมัติ และเซิร์ฟเวอร์ตรวจซ้ำจาก Master |
| สแกน Serial | ยิงบาร์โค้ด/QR ด้วยเครื่องยิง (หรือกล้อง) บันทึกว่างานผ่านสถานีไหน ใคร เวลาไหน เตือนถ้าข้ามสถานีหรือสแกนซ้ำ |

**ออฟไลน์:** ถ้าเน็ตหลุด ข้อมูลจะเก็บในเครื่อง (ไอคอนลูกศรแสดงจำนวนรอส่ง) แล้วส่งให้อัตโนมัติเมื่อกลับมาออนไลน์ ระบบกันบันทึกซ้ำด้วยรหัส ClientId

## แก้ปัญหา

| อาการ | วิธีแก้ |
|---|---|
| `Token ไม่ถูกต้อง` | Token ที่แท็บเล็ตไม่ตรงกับ Script Properties `API_TOKEN` |
| `ยังไม่ได้ตั้ง API_TOKEN` | รัน `initToken` |
| `ไม่พบชีต ...` | รัน `setupSheets` |
| `ผู้ใช้ ... ไม่มีสิทธิ์บันทึก` | เพิ่มรหัสพนักงานในชีต `Users` (Active = Y) |
| OWS ไม่ขึ้น | ตรวจชีต `DocIndex` มี Url และไฟล์แชร์แบบลิงก์ |
| แก้โค้ดแล้วไม่เปลี่ยน | Deploy เป็น New version |
