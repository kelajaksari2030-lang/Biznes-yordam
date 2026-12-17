# BiznesYordam - Bepul Render Web Xizmati va Firebase O'rnatish Qo'llanmasi

Ushbu qo'llanma **BiznesYordam** loyihasining backend qismini hech qanday boshlang'ich to'lovsiz (**$0/oy**, mutlaqo bepul) **Render** platformasida ishga tushirish uchun mo'ljallangan. Barcha amallarni telefon (Android / iPhone) yoki kompyuter brauzeri orqali bajarish mumkin.

---

## 🎯 Arxitektura va Imkoniyatlar

1. **Frontend**: Vite + React ilovasi (AI Studio yoki har qanday bepul hostingda ishlaydi).
2. **Backend**: Render Free Web Service (Node.js + Express).
3. **Ma'lumotlar bazasi**: Mavjud Firebase Firestore (`ai-studio-biznesyordam-e0d6389f-9af4-4469-a3e0-1826035a54fd`).
4. **Autentifikatsiya**: Google orqali Firebase Authentication (ID Token tekshiruvi).
5. **Xavfsiz kvota**: Bepul (5 ta), Pro (50 ta), Ultra (200 ta) kunlik limitlar server tranzaksiyasi orqali atomar tarzda nazorat qilinadi.

---

## 📱 1-QADAM: Firebase Xizmat Kalitini Olish (5 daqiqa)

1. Telefonda brauzerni oching va [console.firebase.google.com](https://console.firebase.google.com) manziliga kiring.
2. `gen-lang-client-0498548617` loyihangizni tanlang.
3. Yuqoridagi tishli g'ildirakcha ⚙️ belgisini bosing va **Project settings** (Loyiha sozlamalari) bo'limiga o'ting.
4. **Service accounts** (Xizmat hisoblari) yorlig'ini bosing.
5. Pastroqda joylashgan **Generate new private key** (Yangi shaxsiy kalit yaratish) ko'k tugmasini bosing.
6. Tasdiqlash oynasida **Generate key** tugmasini bosing. Telefonga bitta `.json` fayl yuklanadi (masalan: `gen-lang-client-0498548617-firebase-adminsdk-....json`).
7. Ushbu faylni istalgan matn muharririda oching. Undagi butun matn (barcha `{ ... }` qavslar bilan birga) Render uchun kerak bo'ladi.

> ⚠️ **Muhim eslatma:** Ushbu kalit maxfiy hisoblanadi. Uni hech qachon GitHub-ga yuklamang yoki frontend kodiga yozmang. U faqat Render maxfiy o'zgaruvchilarida saqlanadi.

---

## 🚀 2-QADAM: Render.com da Bepul Web Xizmat Ochish (5 daqiqa)

1. Brauzerda [render.com](https://render.com) saytiga kiring.
2. **Get Started** yoki **Sign Up** tugmasini bosib, GitHub yoki Google hisobingiz orqali ro'yxatdan o'ting (**Karta kiritish talab etilmaydi!**).
3. Asosiy sahifada **New +** tugmasini bosing va **Web Service** ni tanlang.
4. Loyiha kodi joylashgan GitHub repozitoriysini ulang (yoki public Git URL manzilini kiriting).
5. Sozlamalarni quyidagicha to'ldiring:
   - **Name**: `biznesyordam-backend` (yoki o'zingizga yoqqan nom)
   - **Region**: `Singapore (Southeast Asia)` (O'zbekistonga eng yaqin va tezkor)
   - **Branch**: `main`
   - **Root Directory**: `server`
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Instance Type**: **Free ($0/month)** ni tanlang.

---

## 🔐 3-QADAM: Render Maxfiy O'zgaruvchilarini Kiritish (Environment Variables)

Xuddi shu sahifada yoki ochilgan xizmatning **Environment** bo'limida quyidagi o'zgaruvchilarni qo'shing:

| O'zgaruvchi Nomi | Tavsifi / Namunaviy Qiymati | Majburiymi? |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Ha |
| `PORT` | `10000` (Render o'zi avtomatik ham o'rnatadi) | Ha |
| `CORS_ORIGIN` | Frontend origin(lar)i, vergul bilan ajratiladi; `*` ishlatmang; `NODE_ENV=production`da localhost qabul qilinmaydi | Ha |
| `FIREBASE_PROJECT_ID` | `gen-lang-client-0498548617` | Ha |
| `FIRESTORE_DATABASE_ID` | `ai-studio-biznesyordam-e0d6389f-9af4-4469-a3e0-1826035a54fd` | Ha |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | 1-qadamda yuklab olingan `.json` fayl ichidagi barcha matn | **Ha (A varianti)** |
| `TELEGRAM_BOT_TOKEN` | @BotFather bergan token. Qo'yilsa, har kuni 21:00 da (Toshkent) ulangan foydalanuvchilarga kunlik hisobot va ombor ogohlantirishi avtomatik yuboriladi | Yo'q (avtomatik hisobot uchun kerak) |
| `TELEGRAM_REPORT_TIME` | Kunlik hisobot vaqti, standart `21:00` (Toshkent vaqti) | Yo'q |

*(Agar telefoningizda butun JSON ni nusxalash qiyin bo'lsa, JSON ichidagi `client_email` ni `FIREBASE_CLIENT_EMAIL`, va `private_key` ni `FIREBASE_PRIVATE_KEY` o'zgaruvchilariga alohida ham kiritishingiz mumkin).*

Barcha o'zgaruvchilarni kiritgach, **Save Changes** yoki **Create Web Service** tugmasini bosing. Render loyihani avtomatik quradi va ishga tushiradi (taxminan 1-2 daqiqa).

Tayyor bo'lgach, Render sizga quyidagicha bepul havola beradi:
`https://biznesyordam-backend.onrender.com`

Brauzerda `https://sizning-servisingiz.onrender.com/health` manziliga kiring — `{"status":"healthy"}` yozuvi chiqsa, backend to'liq ishga tushgan bo'ladi!

---

## 🔗 4-QADAM: Frontendni Render Backendiga Ulash

Frontend loyihangizning `.env` fayliga (yoki hosting muhitiga) Render bergan havolani qo'shing:

```env
VITE_BACKEND_API_URL=https://biznes-yordam.onrender.com
```

Bu qiymat hozirgi production frontend bundle'ida ishlatilgan manzil. `VITE_` prefiksli o'zgaruvchilar **build vaqtida** kodga yoziladi: qiymatni o'zgartirsangiz, saytni qayta build/deploy qilish shart. Backend URL bo'lmasa, ilova taxminiy manzil ishlatmaydi va foydalanuvchiga tushunarli xato ko'rsatadi.

Shundan so'ng frontenddagi AI modullari (Reklama generatori, AI Lab, Customer Replies, Business Diagnostics, Today Navigator) Render serveringiz orqali xavfsiz kvotani tekshirib javob oladi.

### Cloudflare Pages / Workers build environment

Cloudflare Pages (yoki `wrangler deploy` bilan Workers) loyihasida **Settings → Environment variables** bo'limida build vaqti uchun quyidagilarni kiriting:

| O'zgaruvchi | Qiymat | Majburiymi? |
| :--- | :--- | :--- |
| `VITE_BACKEND_API_URL` | `https://biznes-yordam.onrender.com` | Ha |
| `VITE_FIREBASE_API_KEY` | Firebase Web API key | Ha (yoki `firebase-applet-config.json` ishlatiladi) |
| `VITE_FIREBASE_APP_ID` | Firebase Web App ID | Ha (yoki json fallback) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Sender ID | Ha (yoki json fallback) |

Muhim: `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `AUTOCOMPLETE_API_KEY` kabi maxfiy kalitlarni Cloudflare build environment'ga **qo'ymang**. Ular faqat Render backend'da turadi.

Render tomonda esa `CORS_ORIGIN` ichida frontend production origin'i bo'lishi kerak:
`https://biznes-yordam.aslamboy927.workers.dev` (vergul bilan ajratib localhost originlarini ham qo'shish mumkin).

---

## 💤 Render Bepul Tarifining Muhim Xususiyati (Cold Start)

- **Uyqu rejimi**: Render'ning bepul veb-xizmatlari 15 daqiqa davomida hech kim kirmasa, resurs tejash uchun avtomatik "uyqu" (spin down) holatiga o'tadi.
- **Uyg'onish vaqti**: 15 daqiqadan so'ng kimdir birinchi marta reklama yaratmoqchi bo'lsa, server uyg'onishi uchun taxminan **30-50 soniya** vaqt oladi.
- BiznesYordam frontendida ushbu holat uchun maxsus qulay bildirishnoma tayyorlangan — mijoz kutib tursa, server uyg'ongach so'rov muvaffaqiyatli bajariladi va keyingi barcha so'rovlar soniyaning ulushlarida tez ishlaydi.


### Admin huquqlarini xavfsiz sozlash

Admin vakolati hamma joyda faqat Firebase custom claim `admin: true` orqali beriladi: Firestore qoidalarida, backendda va frontendda. Email manzil yoki Firestore profil maydoni admin huquqi manbai emas. Claim faqat Firebase Admin SDK bilan serverda beriladi (`server/src/adminClaimProvisioning.ts`). Claim qo'yilgach, foydalanuvchi qayta kirmasa ham token yangilanadi. `SUBSCRIPTION_AUDIT_ON_BOOT=true` mavjud Pro/Ultra profillarini faqat o'qib, Render logiga umumiy sonni chiqaradi.


### Firestore qoidalarini deploy qilish

`firestore.rules` fayli Firebase konsolida qo'lda nusxalanmaydi. Uni quyidagi usullardan biri bilan deploy qiling:

**1-usul: GitHub Actions orqali (tavsiya etiladi)**

1. GitHub repozitoriyda **Settings → Secrets and variables → Actions** bo'limiga `FIREBASE_SERVICE_ACCOUNT_KEY` nomli secret qo'shing. Qiymat — Firebase service account JSON faylining to'liq matni.
2. GitHub'da **Actions → Deploy Firestore Rules → Run workflow** tugmasini bosing.
3. Ish tugagach, Firebase Console → Firestore → Rules bo'limida qoidalar yangilanganini tekshiring.

**2-usul: Kompyuterda Firebase CLI bilan**

```bash
npx firebase-tools login
npm run deploy:rules
```

`firebase.json` qaysi loyiha va nomlangan ma'lumotlar bazasiga deploy qilinishini belgilaydi. Qoidalarni deploy qilishdan oldin `npm run test:rules` bilan emulator testlarini ishga tushirish mumkin.

### CORS ruxsat etilgan domenlari

`CORS_ORIGIN` qiymatiga frontendning aniq origin manzilini kiriting (masalan, `https://biznes-yordam.aslamboy927.workers.dev`). Bir nechta domen bo'lsa, vergul bilan ajrating: `https://a.example,https://b.example`.

Qoidalar:
- `*` wildcard hech qachon qabul qilinmaydi va e'tiborsiz qoldiriladi.
- `NODE_ENV=production` bo'lganda `localhost`, `127.0.0.1` va `::1` manzillari ro'yxatdan olib tashlanadi.
- `CORS_ORIGIN` berilmasa yoki umuman yaroqsiz bo'lsa, xavfsiz standart ro'yxat ishlatiladi: production frontend origin'i (`https://biznes-yordam.aslamboy927.workers.dev`), developmentda qo'shimcha `http://localhost:3000` va `http://127.0.0.1:3000`.
- `CORS_ORIGIN` to'g'ri berilganda u standart ro'yxatni to'liq almashtiradi.
- Ruxsat etilmagan brauzer origin'iga `403` va `{"error":"cors_origin_not_allowed"}` JSON javobi qaytadi; CORS sarlavhasi qo'shilmaydi. Bu oddiy backend xatolaridan (401, 400, 500) alohida kod bilan ajralib turadi.
- Ruxsat etilgan origin uchun `OPTIONS` preflight so'roviga `204` javob va `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers` sarlavhalari qaytadi.
