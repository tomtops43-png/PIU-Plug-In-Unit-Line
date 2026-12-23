/*
 * PIU Line Web — client configuration
 * --------------------------------------------------------------
 * API_URL = Google Apps Script Web App (ลงท้าย /exec) ทุกเครื่องใช้ตัวนี้ ไม่ต้องตั้งค่าเครื่องใหม่
 * ข้อมูลทุกอย่างต้องเข้าสู่ระบบด้วยรหัสพนักงาน + รหัสผ่านก่อน (ตรวจที่ Code.gs)
 * แก้ Code.gs แล้วให้ Deploy เป็น New version เสมอ (URL จะไม่เปลี่ยน)
 *
 * ห้ามใส่ TOKEN ในไฟล์นี้ เพราะ repo เป็น Public
 */
window.PIU_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfycbzI5f5xAOeiKWBdEvRNfXKnjbqurzRh761Y_kKauQQ-aHXLW5oZa4PxvST5FYRi6d90/exec",

  LINE_NAME: "PIU Line",

  MODELS: [
    { code: "KSB100DTR48S332-7978-3", short: "KSB100", desc: "63A · Metal box" },
    { code: "KSB125HD402-8515-2", short: "KSB125", desc: "125A" }
  ],

  STATIONS: [
    { code: "ST.01", name_th: "สถานี 1", name_en: "Station 1" },
    { code: "ST.02", name_th: "สถานี 2", name_en: "Station 2" },
    { code: "ST.03", name_th: "สถานี 3", name_en: "Station 3" },
    { code: "ST.04", name_th: "สถานี 4", name_en: "Station 4" },
    { code: "ST.05", name_th: "สถานี 5", name_en: "Station 5" },
    { code: "ST.06", name_th: "สถานี 6", name_en: "Station 6" },
    { code: "ST.07", name_th: "สถานี 7 · ทดสอบ", name_en: "Station 7 · Test" },
    { code: "ST.08", name_th: "สถานี 8 · แพ็ค", name_en: "Station 8 · Packing" } // จุดสแกนแพ็ค (สแกนจุดเดียวของไลน์)
  ],

  // กะทำงาน: start/end = เวลาเริ่ม/จบกะ, breaks = ช่วงพัก (ไม่นับเป็นเวลาผลิตใน OEE)
  // ot = ช่วงทำ OT (นับเป็นเวลาผลิตเมื่อตั้งแผนจบหลัง 17:00 หรือมีงานออกหลัง 17:30)
  SHIFTS: [
    { code: "D", name: "กะเช้า", start: "08:00", end: "17:00",
      breaks: [["10:00", "10:10"], ["12:00", "13:00"], ["15:00", "15:10"]],
      ot: ["17:30", "20:00"] }
  ],

  // กะของใบ Daily Check (เหมือนใบกระดาษ) แยกจาก SHIFTS เพราะ SHIFTS ใช้คิด OEE
  // หลังเที่ยงคืนถึง 08:00 กะดึกนับเป็นวันที่เริ่มกะ (กติกาเดียวกันใน Code.gs dailyDate_)
  DAILY_SHIFTS: [{ code: "D", name: "กะเช้า" }, { code: "N", name: "กะดึก" }],

  // รหัสเข้าหน้า "สแกนแพ็ค" (ใส่ครั้งเดียวต่อการเปิดแอพ · เว้นว่าง "" = ไม่ต้องใส่รหัส)
  PACK_PIN: "1234",

  // การสแกน
  SCAN: {
    GAP_SEC: 10,        // หลังสแกนสำเร็จ สถานีนั้นรับสแกนใหม่ได้อีกครั้งหลังกี่วินาที (กันเบิ้ล)
    MIN_LEN: 6,         // โค้ดที่สั้นกว่านี้ไม่รับ (กันยิงโดนบาร์โค้ดเล็ก เช่น Qty)
    BLOCK_REPEAT: false, // บาร์โค้ดกล่องเป็นเลขเดียวต่อรุ่น จึงนับทุกครั้งที่ยิง (กันเบิ้ลด้วย GAP_SEC)
    AUTO_MS: 300,       // เครื่องยิงที่ไม่ส่ง Enter: นับเองเมื่อหยุดรับตัวอักษรกี่มิลลิวินาที
    AUTO_SLOW_MS: 1500  // ถ้าพิมพ์มือ (ช้า) รอนานกว่านี้ก่อนนับ · กด Enter ได้ทันที
  },

  // OEE: Cycle time มาตรฐาน (วินาที/ชิ้น) ของแต่ละรุ่น = สถานีคอขวด
  IDEAL_CT_SEC: {
    "KSB100DTR48S332-7978-3": 415.2,
    "KSB125HD402-8515-2": 236.7
  },
  OEE_TARGET: 85,

  // สแกนแพ็ค: 1 การสแกน (1 กล่อง) = กี่ชิ้น ค่าเริ่มต้นของแต่ละรุ่น (แก้ได้ที่หน้าสแกนแพ็ค)
  PACK_QTY: {
    "KSB100DTR48S332-7978-3": 1,
    "KSB125HD402-8515-2": 1
  },

  // อาการเสียเริ่มต้น (เพิ่ม/แก้ได้ในชีต Master: Type = DEFECT)
  DEFECTS: ["Torque ไม่ถึง / สกรูหลวม", "ไม่มีมาร์คสี", "ต่อสายผิดตำแหน่ง / สลับสาย", "สายหลุด / หางปลาไม่เต็มขั้ว",
            "ชิ้นส่วนผิด / ขาด", "Pilot light ไม่ติด", "ทดสอบไม่ผ่าน Ground", "ทดสอบไม่ผ่าน IR", "ทดสอบไม่ผ่าน Hi-pot",
            "ทดสอบไม่ผ่าน Load", "ชิ้นงานเสียหาย / รอยขีดข่วน"],

  // สาเหตุ Andon (เพิ่ม/แก้ได้ในชีต Master: Type = ANDON)
  ANDON_LATE_MIN: 10, // an Andon open this many minutes turns dark red and blinks (Andon page, line overview, Dashboard/TV)
  ANDON_CATEGORIES: ["ขาดวัสดุ / ชิ้นส่วน", "เครื่องมือ / เครื่องจักรเสีย", "ปัญหาคุณภาพ", "ตู้ทดสอบมีปัญหา", "รอหัวหน้า / ช่าง", "ความปลอดภัย", "อื่น ๆ"],

  // ส่งคิวที่ค้างทุกกี่วินาที เมื่อออนไลน์
  FLUSH_INTERVAL_SEC: 20
};

/*
 * ข้อมูลตัวอย่างสำหรับโหมด DEMO เท่านั้น (ไม่ใช่สเปคจริง)
 * ข้อมูลจริงอยู่ในชีต Master / DocIndex บน Google Sheets
 */
window.PIU_DEMO = {
  users: [
    // Role: OP / LEADER / QC / ADMIN, Stations: สถานีที่ผ่านการอบรม (ว่าง หรือ ALL = ทุกสถานี), position: ตำแหน่ง (ชุดข้อสอบ / เป้า Skill Matrix)
    { empId: "1001", name: "พนักงานตัวอย่าง", role: "OP", stations: "ST.01, ST.02, ST.03", trainedDate: "2026-11-23", position: "OP" },
    { empId: "1002", name: "พนักงานตัวอย่าง 2", role: "OP", stations: "ST.04, ST.05, ST.06, ST.07", trainedDate: "2026-11-23", position: "TECH" },
    { empId: "5001", name: "QC ตัวอย่าง", role: "QC", stations: "ALL", position: "QC" },
    { empId: "9001", name: "หัวหน้าไลน์ตัวอย่าง", role: "LEADER", stations: "ALL", position: "LEADER" },
    { empId: "9999", name: "Admin ตัวอย่าง", role: "ADMIN", stations: "ALL" }
  ],
  // โครงเดียวกับชีต Master: type, model, station, step, item, criteria, inputType, min, max, unit, note
  master: [
    // Type MODEL = รายชื่อรุ่น: item = ชื่อสั้น, criteria = คำอธิบาย, note = เลขเอกสาร, ct = CT มาตรฐาน (วินาที/ชิ้น), packQty = ชิ้นต่อ 1 สแกน, barcode = บาร์โค้ดบนกล่องของรุ่นนี้ (ตัวอย่าง)
    { type: "MODEL", model: "KSB100DTR48S332-7978-3", item: "KSB100", criteria: "63A · Metal box", ct: 415.2, packQty: 1, barcode: "DEMO-KSB100" },
    { type: "MODEL", model: "KSB125HD402-8515-2", item: "KSB125", criteria: "125A", ct: 236.7, packQty: 2, barcode: "2430992292/10" },
    { type: "DAILY", model: "*", station: "*", step: 1, item: "พื้นที่ทำงานสะอาด เป็นระเบียบ (ตัวอย่าง)", inputType: "OKNG" },
    { type: "DAILY", model: "*", station: "*", step: 2, item: "OWS ฉบับล่าสุดอยู่ที่สถานี (ตัวอย่าง)", inputType: "OKNG" },
    { type: "DAILY", model: "*", station: "*", step: 3, item: "เครื่องมือพร้อมใช้ สติกเกอร์สอบเทียบไม่หมดอายุ (ตัวอย่าง)", inputType: "OKNG" },
    { type: "DAILY", model: "*", station: "*", step: 4, item: "ทดสอบตู้ด้วยชิ้นงานตัวอย่าง OK/NG (ตัวอย่าง)", inputType: "OKNG" },
    { type: "FP", model: "*", station: "*", step: "P", item: "ตรวจชิ้นส่วน / เครื่องมือ ให้ถูกต้องตาม OWS", criteria: "P/N ตรงตาม OWS (ตัวอย่าง)", inputType: "OKNG" },
    { type: "FP", model: "*", station: "*", step: 1, item: "ขันสกรูตามค่า Torque (ตัวอย่าง)", criteria: "ค่าตัวอย่าง 1.0–2.0", inputType: "NUMBER", min: 1.0, max: 2.0, unit: "N·m" },
    { type: "FP", model: "*", station: "*", step: 2, item: "มาร์คหัวน็อตหลังขัน (ตัวอย่าง)", criteria: "มีมาร์คครบทุกจุด", inputType: "OKNG" }
  ],
  docs: []
};
