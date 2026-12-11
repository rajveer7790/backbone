# Tracker setup: Google Sheet in your Drive (one time, about 10 minutes)

The **Tracker** tab saves records straight into a Google Sheet in your own Google Drive.
The website talks to a small script inside that sheet (Google Apps Script). Nothing is stored on Netlify or GitHub.

```
Website (Tracker tab / "Save to tracker")  ──►  Apps Script web app  ──►  Google Sheet in your Drive
                                                                               └─ Download Excel any time
```

## 1. The tracker sheet ✅ done
Your Google Sheet **"BackBone"** (tab **Vendor Tracker**) is already set up with your 19 rows, the same columns,
formulas and colours as the Excel file, a hidden ID column, and India time zone.
(For a fresh copy elsewhere: upload the xlsx to Drive → File → Save as Google Sheets.)

## 2. Add the script
1. In that Google Sheet: **Extensions → Apps Script**.
2. Delete everything in `Code.gs`, paste the contents of `google-apps-script/Code.gs` from this project.
3. On line 9 change `CHANGE-THIS-KEY` to your own secret, e.g. `bf-7319-rajveer` (no spaces). Don't share it.
4. Click **Save** (💾).
5. **Project Settings (⚙)** → Time zone → **(GMT+05:30) India Standard Time**.

## 3. Deploy it as a web app
1. **Deploy → New deployment** → gear icon → **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**.
3. **Deploy** → **Authorize access** → choose your Google account →
   "Google hasn't verified this app" → **Advanced → Go to (project name) (unsafe)** → **Allow**.
   (It's your own script; this warning is normal.)
4. Copy the **Web app URL**. It ends in `/exec`.

## 4. Connect the website
1. Open the website → **Tracker** tab.
2. Paste the URL and your key → **Connect**.
3. Do this once on each phone or laptop you use (settings are saved only in that browser).

The first connect adds a hidden **ID** column (M) to the sheet so every row can be edited or deleted
safely, and makes the totals and status formulas cover all rows. Your layout and formatting stay as they are.

## Using it
- **Invoice page → Save to tracker:** adds the bill's products, shipping and round-off rows.
  Saving the same bill again updates its rows (matched by product name). Buy amount, input GST,
  platform and payment you already entered are kept.
- **Calculate price** on a product fills Buy amount and Input GST in the tracker automatically.
- **Tracker tab:** tap a row to edit; **Delete** asks you to tap twice; **+ Row** adds a row to a bill.
- Payment received: enter it **once per bill** (on one row). Status then shows Received / Part received / Not received.
- **Download Excel** gives an .xlsx copy. **Open sheet** opens the Google Sheet.
- Undo a mistake in the sheet: **File → Version history**.

## Changing the script later
**Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.** The URL stays the same.

## Safety
Anyone who has both the URL **and** your key can edit the tracker. Keep the key private. If it leaks,
change `KEY` in the script, deploy a new version, and type the new key in the website.
