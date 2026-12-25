# Factory ERP: istemal aur onboarding guide

Yeh guide batati hai ki project kaise chalayein, nayi factory (tenant) kaise jodein, aur use ERP istemal karne ke liye kaise dein. Developer details ke liye [web/README.md](web/README.md) dekhein.

## 1. Project mein kya hai

| Folder | Kya hai |
|---|---|
| `web/` | Website (Next.js), port 3000 |
| `api/` | Server (NestJS) aur database ki SQL files, port 4000 |
| `docs/`, `test/` | Architecture aur requirements ke documents |

Do alag login hain:

| Kaun | Kahan | Kya karta hai |
|---|---|---|
| **Aap (super admin)** | `/platform/login` | Factory jodna, plan, users aur password |
| **Factory ke log** | `/login` | Apna ERP chalana |

Har factory ka data alag rehta hai.

## 2. Pehli baar chalana

Zaroori: Node.js, npm aur Docker.

### `api/.env` file

```bash
POSTGRES_PASSWORD=apna-db-password
DATABASE_URL=postgres://factoryerp:apna-db-password@127.0.0.1:55432/factoryerp
API_HOST=127.0.0.1
API_PORT=4000

# Super admin. Email @factoryerp.in ka hi hona chahiye, password kam se kam 14 akshar.
PLATFORM_ADMIN_EMAIL=admin@factoryerp.in
PLATFORM_ADMIN_PASSWORD=yahan-lamba-password-likhein
PLATFORM_ADMIN_TOTP_SECRET=
```

Password mein `@ : / #` jaise nishan hon to `DATABASE_URL` mein unhe URL-encode karna padta hai. `.env` ko kabhi Git par na daalein.

### Database aur server

```bash
cd api
docker compose --env-file .env up -d postgres
npm install
npm run build
npm run setup:totp     # login code ka secret .env mein likhta hai
npm run db:migrate     # database tables banata ya update karta hai
npm run seed:admin     # super admin banata hai
npm run start:dev
```

`.env` se `PLATFORM_ADMIN_TOTP_SECRET` ki value Google Authenticator jaise app mein daalein. Login par 6 ank ka code wahin se milega.

### Website (doosre terminal mein)

```bash
cd web
npm install
npm run dev
```

Ab <http://localhost:3000/platform/login> kholein.

**Roz chalane ke liye:** `api/` mein `npm run start:dev` aur `web/` mein `npm run dev`. Naya code lene ke baad `api/` mein `npm run build && npm run db:migrate` bhi chalayein.

## 3. Nayi factory onboard karna

### Factory se pehle yeh le lein

- Kanooni naam, GSTIN, poora pata, PIN code, saalana turnover
- Owner ka naam, email aur mobile
- Staff ki list: naam, email aur kaam
- Items, customers, vendors aur opening stock ki Excel ya Tally XML file
- Bank details, aur invoice par likhne wali terms

### Step A: Factory banayein (super admin)

1. `/platform/login` par login karein.
2. **Onboard tenant** kholein aur 6 step bharein: Company, Plan & billing, Industry template, Owner admin, Onboarding team, Review & create.
3. **Owner admin** step mein owner ka password set karein (10 ya zyada akshar, letters aur numbers dono).

> Invite email abhi nahi jaata. Email aur password owner ko khud surakshit tarike se dein. Screen par "demo tenant" likha dikhe to bhi factory database mein asli banti hai.

> Industry template abhi sirf note hota hai. Usse items ya routing apne aap nahi bante.

Plan ke hisaab se modules khulte hain:

| Plan | Modules |
|---|---|
| **Starter** | Sales, purchase, stock, GST, Tally |
| **Growth** | Starter + manufacturing, costing, job-work, shop floor, WhatsApp |
| **Pro** | Growth + HR, advanced reports |

Kisi ek factory ke liye module on/off karna ho to tenant kholkar **Plan & features** mein jaayein.

### Step B: Staff ke login banayein (super admin)

`/platform/users` par **Add user** dabayein, factory aur role chunein, aur password set karein.

| Role | Kiske liye |
|---|---|
| Owner | Maalik. Sab kuch dekhta aur manzoor karta hai |
| Plant manager | Poora plant, finance aur settings chhodkar |
| Production head | Utpadan, stock, job-work |
| Store keeper | Stock, maal prapti, challan. Item cost nahi dikhta |
| Accountant | Invoice, payment, GST, Tally |
| Sales & purchase | Quotation, order, customer, vendor |

> Factory ke andar **Settings → Users & roles** page abhi sample data dikhata hai. Users hamesha super admin se banayein.

### Step C: Factory ki setting (owner ke login se)

`/login` par owner ke email se login karke isi kram mein karein:

1. **Settings → Company:** pata, city, PIN code, bank details. e-Invoice ke liye zaroori.
2. **Settings → Approval rules:** kitni rakam ke upar kiski manzoori lage.
3. **Settings → Document templates:** rang, terms, copies.
4. **Inventory → Warehouses:** standard godaam jaanchein.
5. **Settings → Data import:** pehle Items, phir Customers, Vendors, aur sabse aakhir mein Opening stock.
6. **Manufacturing → Work centres**, phir **Bills of materials:** machine, routing aur BOM banakar active karein.
7. **Sales → Price lists:** agar rate list hai.

Import mein template download karke bharna sabse aasaan hai. Galat rows ki error report milti hai, use theek karke dobara import karein.

### Step D: Ek trial order

Asli kaam se pehle ek chhota order shuru se ant tak chalayein (section 4). Trial ke documents asli number series mein jaate hain, isliye ho sake to isse ek alag test factory mein karein.

Sab theek ho to super admin mein tenant kholkar **Go-live checklist** poori karein aur Stage ko **Live** karein.

## 4. Factory mein roz ka kaam

### Bikri

1. **Sales → Quotations**, phir **Sales orders**. Order bharkar **Confirm** karein.
2. Credit limit ya discount zyada ho to order **Approvals** mein ruk jaata hai.
3. **Create delivery** se challan banta hai aur stock ghatta hai.
4. **Delivery challans** mein **Create invoice**, phir invoice kholkar **Post invoice**.
5. Paisa aane par invoice mein **Record payment**.

> **Abhi ki kami:** "Create delivery" button tabhi dikhta hai jab order par "Generate production plan" dabaya ho. Woh button sirf dikhawe ke work order number jodta hai. Asli utpadan neeche diye tarike se karein.

### Kharid

1. **Purchase orders** mein order banayein, **Confirm order** karein.
2. Maal aane par **Receive goods**, phir GRN post karein. Stock badhta hai.
3. **Purchase bills** mein bill milaan karke post karein.
4. **Finance → Receipts & payments** se vendor ko payment.

### Utpadan

1. **Manufacturing → Production plans** mein **Generate from sales orders** dabayein. Confirmed orders se plan ban jaata hai.
2. Plan se work orders banayein. Kam maal ke liye requisition bhi yahin se banti hai.
3. Work order ko release karein, maal issue karein, phir good/reject quantity report karein.

### Job-work

**Job-work → Challans** se maal bhejein aur wapas lein. Doosre rajya mein bhejne par e-way bill number zaroori hai. Return limit se 60 din pehle ghanti (alerts) mein soochna aati hai.

### GST

- **e-Invoice:** invoice mein **e-Invoice / record IRN**, JSON download karein, sarkari portal par upload karein, phir IRN aur Ack number wapas bharein.
- **e-Way bill:** invoice mein **e-Way bill** se isi tarah.
- **ITC-04:** Job-work → ITC-04 report.

### Tally

**Finance → Tally export:** pehle Masters file, phir Vouchers file Tally mein import karein. Pehli baar Tally company ki **copy** par karein. Ek hi period dobara import karne se duplicate ban sakte hain.

### Payment yaad dilana

**Finance → Receivables & payables** mein customer chunkar reminder bhejein. Server par WhatsApp set na ho to **Open in WhatsApp** se apne phone ke WhatsApp se bhej sakte hain.

## 5. Factory ko internet par dena

`localhost` sirf aapke computer par chalta hai. Factory ko dene ke liye server chahiye:

1. Ek cloud server (VM) aur domain lein.
2. PostgreSQL chalayein, aur **roz ka backup** set karke use restore karke bhi dekhein.
3. API aur website ko **ek hi server** par chalayein, kyunki website API ko `127.0.0.1:4000` par dhoondti hai:
   ```bash
   cd api && npm ci && npm run build && npm run db:migrate && NODE_ENV=production npm start
   cd web && npm ci && npm run build && npm start
   ```
4. Dono ko `pm2` ya `systemd` se chalayein, taaki restart par khud chalu hon.
5. Nginx ya Caddy se **HTTPS** lagayein aur sirf website (port 3000) bahar kholein. HTTPS ke bina production mein login nahi tikega.
6. Port 4000 aur database ko internet par na kholein.

Phir factory ko domain, unka email aur password dein.

### Live karne se pehle jaanchein

- [ ] Super admin ka lamba password aur authenticator chalu
- [ ] `.env` Git mein nahi hai
- [ ] HTTPS chal raha hai
- [ ] Backup restore karke dekha
- [ ] GST JSON portal par aur Tally file Tally mein CA ke saath test ki
- [ ] Trial order poora chala
- [ ] Factory ke har role ne ek baar login kiya

## 6. Factory ko pehle bata dein: abhi kya nahi chalta

| Feature | Sthiti |
|---|---|
| Shop-floor tablet (`/shopfloor`) | Demo. Entry server par save nahi hoti |
| Sales aur purchase returns | Sample data, save nahi hota |
| Opening balance, financial year lock | Sample data |
| AI calls aur sawaal-jawaab | Code taiyaar hai, keys daalne par chalega (section 8). Asli call par abhi test nahi hua |
| Settings mein Users, Terminals, Data export | Sample data |
| IRN apne aap banna | GST provider (GSP) nahi juda, portal se karna hoga |
| PO, order, invoice ka "Send on WhatsApp" | Message **nahi** jaata, chahe "sent" likha aaye |
| Forgot password | Kaam nahi karta. Super admin naya password set kare |
| SMS | Nahi hai |

## 7. Aam dikkatein

| Dikkat | Kya karein |
|---|---|
| Login ke baad sample company dikhe | API band hai aur demo login khul gaya. API chalu karke dobara login karein |
| "Incorrect email or password" | Super admin → Users se naya password set karein |
| Super admin login nahi hota | Email `@factoryerp.in` ka ho. `npm run seed:admin` dobara chalayein |
| Authenticator code galat | Phone ka time automatic par rakhein |
| Module nahi dikhta | Factory ka plan aur user ka role dekhein |
| Settings "Loading" par atki | `api/` mein `npm run build && npm run db:migrate`, phir API restart |
| Document "approval" mein ruka | **Approvals** page par approver manzoor kare |
| API start par database error | `docker compose --env-file .env up -d postgres` chalayein aur `DATABASE_URL` jaanchein |

WhatsApp aur email ki keys: [web/README.md](web/README.md#messages-optional).

## 8. AI connect karna

AI module har factory ke liye alag se kholna padta hai: super admin mein tenant kholkar **Plan & features** mein **AI smart import** on karein. Iske baad `/ai` khulta hai. Pehli baar owner ya plant manager khole, tab agents aur automations ban jaate hain. Sab shuru mein band rehte hain.

### Bina kisi key ke

**AI Agents → Automations** mein "Run now" dabayein ya on karein (roz subah 7 baje ke baad ek baar chalta hai):

- Kam stock ki requisition
- Purchase bill ka milaan
- Overdue invoice ke reminder (bhejne ke liye WhatsApp ki keys chahiye)
- Late order ki soochna

Jo mile woh **Task approvals** mein aata hai. Manzoori ke bina kuch post ya send nahi hota. Sirf requisition ko aap chahein to bina manzoori ke banne de sakte hain.

### Claude (AI model)

`api/.env` mein yeh daalkar API restart karein. Key [platform.claude.com](https://platform.claude.com) se banti hai:

```bash
ANTHROPIC_API_KEY=apni-key
# CLAUDE_MODEL=claude-opus-5-6   # badalna ho tabhi
```

Isse "Ask your data" aur agent se likhkar baat karna chalta hai. Sawaal ke saath company ke order, stock aur invoice ka data Claude ko jaata hai, aur default model 30 din tak data rakhta hai. Factory ko yeh pehle bata dein.

### Phone calls (Twilio)

Claude ki key ke saath yeh bhi chahiye:

```bash
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=apna-token
PUBLIC_API_URL=https://aapka-domain.com/api
```

`PUBLIC_API_URL` internet se khulna chahiye. `localhost` par phone calls nahi chalenge.

1. **AI settings** mein number jodein aur agent chunein. Bahar call karne ke liye "Outbound" number zaroori hai.
2. Agent ka greeting aur instructions bharein, likhkar try karein, phir **Go live** karein.
3. Aane wali calls ke liye Twilio mein us number par yeh dono (POST) set karein:
   - Voice webhook: `https://aapka-domain.com/api/v1/ai/voice/incoming`
   - Call status changes: `https://aapka-domain.com/api/v1/ai/voice/incoming-status`
4. **Call campaigns** se ek saath kai logon ko call karein.

Dhyan rakhein:

- Har call par Twilio aur Claude dono ka kharcha lagta hai. **Monthly minutes** ki limit pehle set karein.
- App DND list check nahi karta. Sirf apne customers aur vendors ko, chalu kaam ke baare mein call karein.
- Indian number par Twilio ke niyam aur kagaz pehle unse pooch lein.
- Call ki recording save nahi hoti, sirf likhi hui baatcheet.
