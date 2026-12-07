// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// Manta user accounts ← Google Sheet.
//
// The user sync of an instance (backend/src/manta/services/user_sync_service.py) asks this script
// for the users every few minutes and brings the instance's accounts in step
// with them. This script only reads: it checks the shared secret and returns
// the three columns the sync uses. It never changes the sheet.
//
// Sheet columns (row 1 = headers, in any order; other columns are not returned):
//   username  3 to 64 characters from a-z, 0-9, ".", "_" and "-"
//   password  the password of the account
//   status    active, disabled or reset-password
// Keep personal data such as an email address out of this sheet. A column with
// a number can link a row to a sign-up list that is kept elsewhere.
//
// Script properties (Project settings → Script properties), never in the source:
//   SECRET          the shared secret; the same value as the instance's USER_SYNC_SCRIPT_SECRET
//   SPREADSHEET_ID  the Sheet with the users (the ID in its URL)
//
// The sync POSTs JSON as text/plain, read from e.postData.contents.
// Deploy as a web app that runs as you, with access for anyone, and put its
// /exec address in the instance's USER_SYNC_SCRIPT_URL. The secret is the only
// gate, and the answer contains every password, so generate a long random one.

const SHEET_NAME = "Users"; // falls back to the first sheet if missing
const COLUMNS = ["username", "password", "status"];

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const data = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    if (!safeEqual(String(data.secret || ""), props.getProperty("SECRET") || "")) {
      return json({ ok: false, error: "Forbidden" });
    }

    const ss = SpreadsheetApp.openById(props.getProperty("SPREADSHEET_ID"));
    const sheet = ss.getSheetByName(SHEET_NAME) || ss.getSheets()[0];
    // Display values, so a password of digits keeps its leading zeros.
    const cells = sheet.getDataRange().getDisplayValues();
    const header = (cells[0] || []).map((name) => String(name).trim().toLowerCase());
    const at = COLUMNS.map((name) => header.indexOf(name));
    const missing = COLUMNS.filter((name, i) => at[i] === -1);
    if (missing.length) {
      return json({ ok: false, error: "The header row has no " + missing.join(", ") + " column" });
    }

    const values = [COLUMNS].concat(cells.slice(1).map((row) => at.map((i) => row[i])));
    return json({ ok: true, values: values });
  } catch (err) {
    return json({ ok: false, error: err.message });
  }
}

// Compares without stopping at the first difference.
function safeEqual(a, b) {
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
