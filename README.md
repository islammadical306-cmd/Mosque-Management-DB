# Mosque Management System — Starter

এটি আপনার অনুমোদিত মসজিদ ব্যবস্থাপনা ডিজাইনের একটি রানযোগ্য প্রাথমিক প্রজেক্ট। এতে অ্যাডমিন লগইন, ড্যাশবোর্ড, সদস্য সংরক্ষণ, আয়-ব্যয়, স্বয়ংক্রিয় ইনভয়েস, প্রিন্ট/PDF এবং Bulk SMS-এর server-side gateway adapter আছে।

## ১. প্রয়োজন
- Node.js 18 বা তার পরের সংস্করণ
- Google account এবং Google Cloud project
- Google Sheets API enabled
- Google Service Account JSON key
- SMS পাঠাতে অনুমোদিত SMS provider-এর API credentials

## ২. চালু করুন
```bash
npm install
cp .env.example .env
```
Windows PowerShell:
```powershell
Copy-Item .env.example .env
```
`.env` ফাইলে `ADMIN_PASSWORD`, `SESSION_SECRET`, `GOOGLE_SHEET_ID` এবং `GOOGLE_SERVICE_ACCOUNT_JSON` পূরণ করুন। Service Account JSON এক লাইনের JSON হিসেবে বসান। Spreadsheet-টি service account-এর `client_email`-এ Editor হিসেবে share করুন।

তারপর:
```bash
npm start
```
ব্রাউজারে `http://localhost:3000` খুলুন।

প্রথমবার API কল হলে `Members`, `Transactions`, `Invoices`, `SMS_Log` ট্যাব তৈরি ও header বসবে।

## ৩. Google Sheets সেটআপ
1. Google Cloud Console-এ একটি project তৈরি করুন।
2. Google Sheets API enable করুন।
3. Service Account তৈরি করে JSON key download করুন।
4. JSON-এর `client_email`-এ আপনার Google Spreadsheet share করুন (Editor)।
5. Spreadsheet URL-এর `/d/` এবং `/edit`-এর মাঝের অংশটি `GOOGLE_SHEET_ID`।

## ৪. Bulk SMS সেটআপ
`.env`-এ SMS provider-এর URL, API key, sender ID এবং payload field name বসান। এই starter JSON POST করে:
```json
{
  "api_key": "YOUR_KEY",
  "sender_id": "APPROVED_SENDER",
  "number": "01XXXXXXXXX",
  "message": "আপনার বার্তা"
}
```
আপনার SMS provider যদি আলাদা field name, authentication header, form-data, GET request, অথবা আলাদা response format ব্যবহার করে, `sendSms()` function-টি provider-এর official API documentation অনুযায়ী পরিবর্তন করতে হবে। API credentials কখনো frontend-এ দেবেন না। Bulk SMS পাঠানোর আগে provider-এর rate limit, DND/consent এবং বাংলাদেশি টেলিকম নিয়ম যাচাই করুন।

## ৫. গুরুত্বপূর্ণ সীমাবদ্ধতা ও production checklist
এই সংস্করণটি development starter, production-ready accounting system নয়।
- Session বর্তমানে server memory-তে; production-এ secure persistent session store, HTTPS, secure cookies, CSRF protection এবং password hashing যুক্ত করুন।
- Google Sheets বড় ডেটা, বহু concurrent user বা কঠোর হিসাব নিরীক্ষার জন্য আদর্শ transactional database নয়। প্রয়োজন হলে PostgreSQL ব্যবহার করে Sheets-এ sync করুন।
- এই starter-এ edit/delete, full role-based users, approval workflow, duplicate SMS prevention, queued/retry SMS, provider delivery receipts, backup/restore, audit log UI, offline sync এবং পূর্ণ PWA service worker এখনো নেই।
- Invoice number-এ random suffix আছে; high-volume deployment-এ atomic sequence/locking দরকার।
- SMS পাঠানোর আগে সদস্যদের সম্মতি নিন এবং unsubscribe/opt-out ব্যবস্থা যোগ করুন।
- Google Sheets API quota ও SMS provider-এর খরচ/নীতিমালা যাচাই করুন।

## ৬. প্রাথমিক Sheet columns
- Members: created_at, name, phone, group, address, status
- Transactions: created_at, type, category, amount, person, note, invoice_no
- Invoices: created_at, invoice_no, type, person, amount, status, note
- SMS_Log: created_at, recipient_count, message, status, provider_response
