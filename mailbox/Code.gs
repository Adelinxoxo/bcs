/**
 * The mailbox of BCS: turns what players send under "Report a problem" into an email to the account this script is in.
 * It is no part of the add-on. It runs at Google, and the add-on only knows its web address (REPORTS_MAILBOX in
 * src/system/Constants.ts), which does not tell whose it is.
 *
 * To make one of your own:
 * 1. Sign in to the Google account that should get the reports, and open https://script.google.com
 * 2. New project, replace everything in it with this file, and save.
 * 3. Deploy, New deployment, type "Web app". Execute as: Me. Who has access: Anyone. Then Deploy, and allow it to send email.
 * 4. Click Run in the editor: it sends one email to yourself. If it asks for a permission, tick every box.
 * 5. Put the web app URL (it ends in /exec) into REPORTS_MAILBOX.
 * Signed in to several Google accounts, the question may end in an error. A private window with only one helps.
 * After a change: Deploy, Manage deployments, Edit, New version. Then the address stays the same.
 */

/** As in src/modules/Reports.ts */
var MAX_REPORT = 9000;
/** Google lets a free account send 100 emails a day. Whoever is turned away here keeps the report and tries again. */
var MAX_AN_HOUR = 20;
/** The longest Google remembers something for a script, in seconds */
var SIX_HOURS = 21600;

/** To run here in the editor: sends one email to yourself, or says what is missing for that. */
function tryIt() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "BCS mailbox: it works", "Reports of BCS players will arrive here.");
}

/** For a look in the browser whether it is there. */
function doGet() {
  return answer({ ok: true, what: "BCS mailbox" });
}

function doPost(e) {
  var report;
  try {
    report = JSON.parse(e.postData.contents);
  } catch (error) {
    return answer({ ok: false, reason: "unreadable" });
  }
  if (!report || !isText(report.id, 40) || !isText(report.text, MAX_REPORT) || !isText(report.name, 40)
    || typeof report.from !== "number" || typeof report.at !== "number") {
    return answer({ ok: false, reason: "no report" });
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) {
    return answer({ ok: false, reason: "busy" });
  }
  try {
    var memory = CacheService.getScriptCache();
    if (memory.get("got " + report.id)) {
      // They did not hear that it arrived
      return answer({ ok: true });
    }
    var hour = "hour " + Math.floor(Date.now() / 3600000);
    var count = Number(memory.get(hour) || 0);
    if (count >= MAX_AN_HOUR) {
      return answer({ ok: false, reason: "too many" });
    }
    // Plain text: whatever somebody writes stays text
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      name: "BCS reports",
      subject: ("BCS report from " + report.name + " (" + report.from + "): " + shortly(report.text)).replace(/\s+/g, " "),
      body: report.text + "\n\n-- \nSent from BCS by " + report.name + " (" + report.from + "), written "
        + new Date(report.at).toUTCString() + ".\nA player wrote this. Do not open links in it that you do not expect.",
    });
    memory.put(hour, String(count + 1), 7200);
    memory.put("got " + report.id, "1", SIX_HOURS);
    return answer({ ok: true });
  } catch (error) {
    // Most likely that was all the email for today
    console.error(error);
    return answer({ ok: false, reason: "not sent" });
  } finally {
    lock.releaseLock();
  }
}

function isText(value, longest) {
  return typeof value === "string" && value.trim() !== "" && value.length <= longest;
}

/** The first words of what happened, without the heading above them. */
function shortly(text) {
  var line = text.split("\n").filter(function (one) { return one.trim() !== "" && !/^\*\*.*\*\*$/.test(one.trim()); })[0] || "";
  return line.length > 60 ? line.slice(0, 60) + "..." : line;
}

function answer(what) {
  return ContentService.createTextOutput(JSON.stringify(what)).setMimeType(ContentService.MimeType.JSON);
}
