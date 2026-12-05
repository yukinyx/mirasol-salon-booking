# Coolto Cuts - Salon Booking

IT 412 Platform Technologies final project. It runs on Render and stores data in Firebase Firestore.

Customers can:
- browse hairstyles with photos, prices and how long each one takes
- pick a date, then a barber (the freest barbers are shown first, fully booked ones are marked), then an open time slot
- attach their own reference photo
- get a booking reference number and a confirmation notification (bell icon), saved in the database

Staff, on `admin.html` behind a PIN, can:
- see each day's appointments
- view customer photos and notes
- mark bookings done, cancelled or no-show (they then move from Active Appointments to Appointment History, filterable by status)
- open each barber's inbox of new-appointment notifications
- add, edit and delete hairstyles, with a photo uploaded from the device or pasted as a link
- add or remove barbers

- Live URL: _add your onrender.com link here_
- GitHub: https://github.com/buenaflork108-ui/peterpogi67

## Rubric checklist

| Part | Points | Files |
|---|---|---|
| Cloud and PaaS Reflection | 20 | `docs/REFLECTION.md`, `docs/system-diagram.svg` |
| Deployment on Render | 30 | `src/`, `public/`, `render.yaml`, "Deploying to Render" section below |
| Database connection | 25 | `src/db.js` (Firebase Firestore via firebase-admin) |
| API endpoints and testing | 25 | `src/routes.js`, `postman/`, `scripts/api-test.js` |

## Folder layout

```
src/server.js     Express setup, health check, error handler
src/routes.js     API routes and validation
src/schedule.js   Salon hours, stylists, slot and overlap rules
src/db.js         Firestore connection and queries
src/seed.js       Sample hairstyles (with photos) and bookings for an empty database
public/index.html Customer booking page (book.js)
public/admin.html Staff page (admin.js)
public/style.css
docs/             Reflection and system diagram
postman/          Postman collection
scripts/          API test script
```

## Booking rules

- Open Monday to Saturday, 9:00 AM to 6:00 PM. Closed Sundays.
- Bookings start on the hour. A hairstyle that takes 3 hours blocks 3 slots for that stylist, and it must finish by 6:00 PM.
- No past dates or times. Bookings open up to 60 days ahead.
- A stylist can't have overlapping bookings. The check runs in a Firestore transaction, so two people booking at once can't both get the same slot.
- Cancelled bookings free up the slot again.
- Mobile numbers must look like `09171234567` or `+639171234567`.
- Reference photos are resized in the browser to 700px before upload and stored with the booking.

## API

| Method | Route | Staff PIN | Returns |
|---|---|---|---|
| GET | `/api/hairstyles` | | 200 with hairstyles, categories and stylists |
| GET | `/api/hairstyles/:id` | | 200, or 404 |
| POST | `/api/hairstyles` (photo link in `photo`, or an upload in `photoUpload` as a JPG/PNG/WEBP data URL) | yes | 201, 400 invalid input, 401 wrong PIN, 409 name exists |
| PUT | `/api/hairstyles/:id` | yes | 200, 400 invalid input, 404, 409 name used by another hairstyle |
| DELETE | `/api/hairstyles/:id` | yes | 200 (hidden from customers; past bookings unchanged), 404 |
| GET | `/api/images/:id` | | 200 with an uploaded hairstyle photo, or 404 |
| GET | `/api/stylists` | | 200 with the active barbers |
| POST | `/api/stylists` | yes | 201, 400 invalid name, 401 wrong PIN, 409 name exists |
| DELETE | `/api/stylists/:id` | yes | 200, 400 last barber, 404 |
| GET | `/api/availability?date=&hairstyleId=` | | 200 with each barber's open times for the day, most available first |
| GET | `/api/slots?date=&stylist=&hairstyleId=` | | 200 with each time and whether it's open, 400 invalid date |
| POST | `/api/bookings` | | 201, 200 if the same `requestId` was already booked (retry, no duplicate), 400 invalid input, 404 hairstyle not found, 409 slot taken |
| GET | `/api/bookings?date=YYYY-MM-DD` | yes | 200 with bookings and a day summary |
| GET | `/api/bookings/:id` | yes | 200 with full booking including photo, or 404 |
| POST | `/api/bookings/:id/status` | yes | 200, 400 invalid status, 404 |
| GET | `/api/bookings?view=active&date=` | yes | 200 with only bookings still "booked" (Active Appointments) |
| GET | `/api/bookings?view=history&status=&sort=` | yes | 200 with done / cancelled / no-show bookings, counts per status, newest first by default |
| GET | `/api/notifications/unread` | yes | 200 with unread notification counts per barber |
| GET | `/api/notifications/stylists/:id` | yes | 200 with that barber's notifications, or 404 |
| POST | `/api/notifications/stylists/:id/read` | yes | 200, marks that barber's notifications read |
| POST | `/api/my/notifications` | | 200 with the customer's notifications (body: ref + mobile), 404 if they don't match a booking |
| POST | `/api/my/notifications/read` | | 200, marks the customer's notifications read |
| GET | `/api/health` | | 200 with server and database status |

The staff PIN goes in the `x-admin-pin` request header.

Example `POST /api/bookings`:

```json
{
  "hairstyleId": "abc123",
  "stylist": "Jen Mercado",
  "date": "2026-12-05",
  "time": "13:00",
  "customer": "Rowena Dela Cruz",
  "mobile": "09187654321",
  "notes": "Shoulder length",
  "photo": "data:image/jpeg;base64,..."
}
```

`photo` and `notes` are optional.

Example 400 response:

```json
{ "error": "The salon is closed on Sundays", "errors": ["The salon is closed on Sundays"] }
```

## Setting up Firebase

1. Go to console.firebase.google.com, click **Create a project**, and give it a name, for example `coolto-cuts`. Google Analytics is not needed.
2. In the left menu, open **Build > Firestore Database > Create database**.
   - Pick a location (`asia-southeast1` is Singapore, the closest).
   - Choose **Start in production mode**. The app talks to Firestore only through the server, so browsers don't need direct access.
3. Click the gear icon, then **Project settings > Service accounts > Generate new private key**. A `.json` file downloads.
4. Rename that file to `serviceAccountKey.json` and put it in this project folder, next to `package.json`.

**Never upload that key file to GitHub or share it.** It is already listed in `.gitignore`.

The first time the app connects to an empty Firestore, it adds 10 hairstyle choices (8 K-pop idol looks, Hair Rebond, and an "Others" choice where customers describe their own idea) and 5 sample bookings. K-pop looks missing from an existing database are added on the next start. To replace the sample photos with your own, add hairstyles on the staff page using any `https://` image link.

## Running locally

You need Node.js 18 or newer.

```
npm install
npm start
```

Open http://localhost:3000 for booking and http://localhost:3000/admin.html for staff. The default PIN is `1234`; set `ADMIN_PIN` in `.env` to change it.

Without `serviceAccountKey.json`, the app runs with in-memory data that resets on restart. The staff page header shows which one is in use.

## Deploying to Render

1. Push this folder to a public GitHub repository. Check on GitHub that `serviceAccountKey.json` was **not** uploaded.
2. On render.com, click New > Web Service and select the repository.
3. Use these settings: Runtime Node, Build Command `npm install`, Start Command `npm start`, Instance Type Free.
4. Under Environment, add:
   - `FIREBASE_SERVICE_ACCOUNT`: open `serviceAccountKey.json` in Notepad, select all, copy, and paste it as the value.
   - `ADMIN_PIN`: a PIN only the staff know.
5. Optional: set the Health Check Path to `/api/health`.
6. Deploy. The log should show "Connected to Firestore" and then "Your service is live".

Every push to `main` redeploys the app. The free plan sleeps after 15 minutes without traffic, so open the site a minute before presenting.

## Testing

**Postman:**
1. Import `postman/Salon-Booking.postman_collection.json`.
2. Set `baseUrl` to your Render URL and `pin` to your `ADMIN_PIN`.
3. Run the collection in order. It covers 200, 201, 400, 401, 404 and 409 responses.

**Script:**

```
npm run test:api -- https://your-app.onrender.com YOUR_PIN
```

**Screenshots for the documentation:**
- the Render dashboard with a successful deploy
- the live booking page with a hairstyle selected
- the confirmation with a reference number
- the Firebase console under Firestore Database > `bookings`, showing the same booking
- the staff page
- the Postman results
- the GitHub repository

## Photo credits

The sample hairstyle photos are from Wikimedia Commons, used under their CC0, CC BY, CC BY-SA or public domain licenses. Each photo's author and license are shown under it on the booking page and listed in `src/seed.js`.
