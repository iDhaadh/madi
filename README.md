# Madi: guest portal and content system

Madi is the Madifushi guest information portal. Guests open it from a link or QR code, with no app to download. Department heads keep it up to date through a web-based content system.

Madi is **for information only**. It never takes bookings or payments. Every experience page has a **Contact my Hiyani** button, which opens WhatsApp (or shows the villa phone extension) with a message already filled in, and the guest's Hiyani arranges the reservation.

| Address | What it is |
|---|---|
| `/` | Guest site (mobile-first) |
| `/admin/` | Content system for staff |
| `/api/public/content` | Live content as JSON (used by the guest site) |

## Run it

Requirements: **Node.js 22.13 or newer**. It uses Node's built-in SQLite, so there is nothing to install with npm.

```powershell
cd madi-cms
node server.js
```

Then open http://127.0.0.1:3000/ for the guest site and http://127.0.0.1:3000/admin/ for the content system.

On first start the server:
- creates the database at `data/madi.db` and loads the **sample content** from `seed-data.json`;
- creates **test accounts** from `seed-users.json` if that file exists. The emails and passwords are listed in that file.

To start again from scratch, stop the server and delete the `data` folder.

### Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` behind a reverse proxy, or to reach it from other devices |
| `MADI_TZ` | `Indian/Maldives` | Time zone for "today" (visibility dates, notices, What's On) |
| `MADI_DATA` | `./data` | Folder for the database |
| `MADI_UPLOADS` | `./uploads` | Folder for uploaded photos and PDFs |
| `MADI_SECURE_COOKIE` | off | Set to `1` when served over HTTPS (it should be in production) |

## Roles

| Role | Who | Can do |
|---|---|---|
| IT administrator | IT | Everything, including user accounts |
| Approver | Digital Marketing | Edit any section, publish, send items back with a comment, Hiyani contact settings |
| Department editor | Department heads | Edit **their own sections** and their What's On events; send changes for review |
| Front Office | Front Office, duty managers | Directory, opening hours, meal plans, essentials, brochures and notices. These go live straight away. |
| Viewer | Management | Read everything, including guest statistics |

## How content flows

1. **An editor changes an experience** and saves it. Guests keep seeing the last published version.
2. **The editor presses "Send for review".** The item appears in Digital Marketing's review queue on the Overview page.
3. **Digital Marketing either publishes it** (it goes live immediately) **or sends it back with a comment**, which the editor sees at the top of the item.
4. **Every save is kept in the item's history** and can be restored.

Some changes **go live without review**, because they are operational and time-sensitive:
- What's On events
- Section introductions
- Directory and opening hours
- Notices

Other features:
- **Visibility dates.** "Show from" and "Hide after" switch items on and off automatically, which is useful for seasonal offers and festive programmes.
- **"Due for a check".** Live items that nobody has confirmed as accurate in the last 60 days are flagged on the Overview. The editor confirms with **Confirm it's still accurate**.
- **Statistics.** The guest site counts experience page views and "Contact my Hiyani" taps per experience. These appear on the Overview, totalled over the last 30 days. No personal data is stored.
- **Photo resizing.** Photos are resized in the browser to at most 1600 px before upload. Only JPEG, PNG, WebP and PDF files are accepted, up to 8 MB each.

## Guest analytics

To see what guests use and what interests them, open **Guest analytics** in the dashboard. Everyone with an account can see it. Choose a period (today, 7 or 30 or 90 days, 12 months); every figure is compared with the period before.

The page shows:
- **What the data says**: plain-language findings, for example:
  - the busiest time of day;
  - the most viewed experience;
  - the **biggest opportunity**, a popular paid experience that few guests ask to reserve;
  - the experience that converts best;
  - rising interest;
  - **what guests search for but can't find**;
  - the best entry point;
  - the top phone languages.
- **Summary figures**: guests (phones), visits, screens viewed, "Contact my Hiyani" taps, the share of visits that went on to ask the Hiyani, and saves to My list.
- **Daily chart** of guests and Hiyani requests.
- **When guests browse**: a day-by-hour heatmap in resort time.
- **Most interesting sections**.
- **Experiences table** you can sort by views, guests, Hiyani taps, contact rate, saves and trend, with the flags "Interest, few requests" and "Converts well". **Download CSV** exports it.
- **Searches**: the top searches, and searches that found nothing (gaps in the content).
- **How guests find experiences**: home screen, section list, What's On, search, "Pairs well with", or a direct link or QR code.
- **Where visits start**: which QR code or link brought them in.
- **After opening Contact my Hiyani**: WhatsApp, copied the message, or called or closed.
- **Guests' phones**: phone languages and device types.

**Tracking QR codes and links.** Add `?src=` and a short name to each link, so its visits show up under its own name, for example:
- `https://madi.<domain>/?src=villa-qr`
- `https://madi.<domain>/?src=spa-qr#s-spa`
- `https://madi.<domain>/?src=pre-arrival-email`

**Privacy.** Each phone gets a random ID stored on the phone itself, and each visit gets a random visit ID. Madi does **not** record names, villa numbers, phone numbers or IP addresses. The villa number a guest types into the Hiyani message is never sent to the server. Activity older than about 13 months is deleted automatically.

**Demo data.** To preview the page before real guests use Madi, stop the server and run:

```powershell
node server.js --demo-traffic 60
```

This adds 60 days of simulated activity. It is marked as demo data, and the page shows a banner while any is present. Remove it with **Remove demo data** on the page (IT only), or with:

```powershell
node server.js --clear-demo
```

## Hiyani butlers and their QR cards

Each guest has their own butler, and a different butler is assigned for each stay. So the link between a guest and their butler is made on the guest's phone, not by villa.

1. Under **Hiyani butlers**, Front Office, Digital Marketing or IT adds each butler with their photo and a resort work WhatsApp number, then prints their card. **Print all cards** puts four cards on each A4 page.
2. At the welcome, the butler asks the guest to scan the card. It opens `https://<site>/?h=<code>`, and Madi shows "Ahmed is your Hiyani".
3. From then on, every "Contact my Hiyani" message from that phone goes to that butler on WhatsApp. The link ends after the number of days set under **Resort Directory → Hiyani desk** (14 by default), or when the guest scans another butler's card. The guest can also choose "Message the Hiyani desk instead".
4. Guests who haven't scanned a card reach the Hiyani desk number. Set a butler to **Off duty** while they are away, and their guests reach the desk. **New card** replaces a lost card, and the old one stops working at once.

The guest site never receives the list of butlers. It can only look up one butler by the code on their card. Guest analytics shows how many guests scanned a card and what share of WhatsApp messages went straight to the guest's own butler.

## Deploy on a Linux server (Ubuntu or Debian)

```bash
curl -fsSL https://raw.githubusercontent.com/iDhaadh/madi/main/deploy/install.sh -o install.sh
sudo bash install.sh
```

The script:
- installs Node.js 24 if needed, plus git and sqlite3;
- creates a `madi` service account;
- puts the code in `/opt/madi` and the database and uploads in `/var/lib/madi`;
- starts Madi as the `madi` systemd service on `127.0.0.1:3000`, with secure cookies and Cloudflare-aware rate limits turned on;
- sets up nightly backups to `/var/backups/madi`, keeping 14 days;
- asks for the first administrator's email if there are no users yet.

Point the Cloudflare tunnel at `http://localhost:3000`.

| Task | Command |
|---|---|
| Update to the latest code on GitHub | `sudo madi-update` |
| Status / restart | `systemctl status madi` / `sudo systemctl restart madi` |
| Logs | `journalctl -u madi -f` |
| Run a backup now | `sudo -u madi madi-backup` |

## Before going live (checklist for IT)

- [ ] Remove the demo analytics data: `node server.js --clear-demo`.

- [ ] **Delete `seed-users.json`** and the test accounts. Create real accounts:
  `node server.js --create-admin it.lead@yourdomain "IT Lead"`
  This prints a one-time password. Then add users under **Admin → Users**.
- [ ] Replace the sample content with real experiences, prices, terms and photos.
- [ ] Under **Resort Directory**, set the real Hiyani desk WhatsApp number and extension.
- [ ] Under **Hiyani butlers**, add every butler with a work WhatsApp number and print their cards.
- [ ] Under **Admin → Branding** (Digital Marketing and IT), upload the logo and favicon, and set the names, colours and home page welcome.
- [ ] Upload the resort's illustrated map (Resort Directory → Island map → Upload map), then use **Place pin** on every outlet and public area and save. Pins are stored as percentages of the map, so after replacing the map, check each pin again.
- [ ] Serve it over HTTPS behind a reverse proxy (IIS, nginx or Caddy) on a subdomain such as `madi.<resort domain>`. Set `HOST=127.0.0.1` and `MADI_SECURE_COOKIE=1`.
- [ ] Back up `data/` and `uploads/` every night. The database is a single SQLite file.
- [ ] Run it as a service, so it restarts after a reboot: NSSM or a scheduled task on Windows, or systemd or pm2 on Linux.
- [ ] Print location-specific QR codes, for example `https://madi.<domain>/#s-spa` or `/#e-sunset-cruise`, so each placement opens the right page.

## Files

```
server.js            API, database, sign-in, permissions, static files
seed-data.json       Sample content loaded on first start
seed-users.json      Test accounts (delete before going live)
public/index.html    Guest site
public/admin/        Content system (index.html, app.js, admin.css, qr.js for the butler cards)
data/                SQLite database (created on first start)
uploads/             Uploaded photos and PDFs
```

## Security notes

- Passwords are hashed with scrypt.
- Sessions use HttpOnly, SameSite=Strict cookies and expire after 12 hours.
- Sign-in is locked for 15 minutes after 10 failed attempts from the same address.
- Every change is recorded in **Admin → Activity log**.
- All write requests must be JSON. Uploads are checked by their file content, not their name.

## Not included yet (later phases)

- Email reminders for content that is due for a check (it is currently flagged on the dashboard only).
- More languages.
- Villa-specific QR codes that route messages to each guest's own Hiyani.
- Personal itineraries shared by the Hiyani.
