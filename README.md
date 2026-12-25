# ระบบรับส่งผู้ป่วย เทศบาลตำบลบ้านกลาง (Patient Transfer)

ระบบจองรถรับส่งผู้ป่วยที่ **ไม่ใช่กรณีฉุกเฉิน** ระหว่างบ้านกับโรงพยาบาล ประชาชนจองผ่าน LINE เจ้าหน้าที่จัดรถ คนขับ และผู้ดูแลระบบใช้งานผ่านเว็บไซต์ กรณีฉุกเฉินโทร **1669**

## ทดลองใช้งาน (Live access by role)

> **นี่คือระบบทดลอง** กรุณาใช้ชื่อ เบอร์โทร และที่อยู่สมมติเท่านั้น ห้ามกรอกข้อมูลผู้ป่วยจริง และจะไม่มีรถไปรับจริง

| ผู้ทดลอง | ลิงก์ | การเข้าสู่ระบบ |
| --- | --- | --- |
| ประชาชน / ผู้ดูแลผู้ป่วย | **[จองรถผ่าน LINE](https://liff.line.me/2012622841-ICLJ2q8K)** | บัญชี LINE ของท่าน |
| เจ้าหน้าที่จัดรถ คนขับ ผู้ดูแลระบบ | **[เข้าสู่ระบบเจ้าหน้าที่](https://patienttransferbanklang.vercel.app/staff/login)** | ชื่อผู้ใช้และรหัสผ่านที่ได้รับเป็นการส่วนตัว |

เจ้าหน้าที่ทุกบทบาทใช้หน้าเข้าสู่ระบบเดียวกัน ระบบจะเปิดหน้าตามบทบาทของบัญชีให้เอง หรือเปิดตรงได้ที่ [เจ้าหน้าที่จัดรถ](https://patienttransferbanklang.vercel.app/dispatcher) · [คนขับ](https://patienttransferbanklang.vercel.app/driver) · [ผู้ดูแลระบบ](https://patienttransferbanklang.vercel.app/admin)

ครั้งแรกอาจใช้เวลาโหลด 30–60 วินาที เพราะเซิร์ฟเวอร์ทดลองพักการทำงานเมื่อไม่มีผู้ใช้

### ลองตามขั้นตอนนี้

1. **ประชาชน** จองรถล่วงหน้าอย่างน้อย 48 ชั่วโมง
2. **เจ้าหน้าที่จัดรถ** อนุมัติคำขอ แล้วเลือกรถและคนขับ
3. **คนขับ** เห็นงานในรายการงานวันถัดไป และกดเริ่มงานได้เมื่อถึงวันเดินทาง
4. **ประชาชน** เห็นสถานะในหน้าการจองอัปเดตเอง

วิธีใช้แต่ละหน้าจออยู่ใน [คู่มือผู้ใช้](docs/guides/USER-GUIDE.md)

## สำหรับบริษัทผู้ติดตั้ง

ติดตั้งจาก [เวอร์ชันที่ออกล่าสุด (tag)](https://github.com/NITHIKORN-SUTTANU/Patient_Transfer_BanKlang/tags) ไม่ใช่จาก `main` ระบบจริงใช้เซิร์ฟเวอร์และฐานข้อมูลของตนเอง ไม่ใช้ระบบทดลองด้านบน

| เอกสาร | เนื้อหา |
| --- | --- |
| [บันทึกการออกเวอร์ชัน](docs/guides/RELEASE-NOTES.md) | สิ่งที่เปลี่ยนแปลงและ migration ที่ต้องรัน |
| [การติดตั้ง](docs/guides/DEPLOYMENT.md) | ขั้นตอนติดตั้งบนเซิร์ฟเวอร์จริง |
| [รายการตรวจสอบเทศบาลใหม่](docs/guides/NEW-MUNICIPALITY.md) | ข้อมูลที่ต้องเตรียมและลำดับการตั้งค่า |
| [การดูแลระบบ](docs/guides/OPERATIONS.md) | งานประจำวัน การสำรองและกู้คืนข้อมูล |

## For developers

- **Requirements:** the SRS in [English](docs/requirements/SRS.md) and [Thai](docs/requirements/SRS-TH.md), with matching IDs.
- **Guides:** [documentation index](docs/README.md); start with [local development](docs/guides/LOCAL-DEVELOPMENT.md). Progress is in the [integration plan](docs/plans/INTEGRATION-PLAN.md).
- **Trial hosting:** web on Vercel, API on Render, PostgreSQL on Supabase. Pushing to `main` deploys the web and API but does not run migrations.
- **Trial LINE entry:** LIFF app `2012622841-ICLJ2q8K`; its Endpoint URL must be `https://patienttransferbanklang.vercel.app/booking`.
- **Builds:** `npm run build` always uses the real API and database, with demo mode off. `npm run build:demo` or `npm run dev:demo` previews every role from browser storage, without a database or LINE.
- **Safety:** keep `ALLOW_LINE_DELIVERY=false` unless real LINE messages are authorized. `ALLOW_ADMIN_SEED=true` is for test environments only. Never commit passwords, keys or patient data; this repository is public.
