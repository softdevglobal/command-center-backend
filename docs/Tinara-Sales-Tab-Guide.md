# The Sales tab, box by box: what each part does and how to set up a call

For staff using **BMS Pro Trade, Sales tab**. This explains every box in the lead panel (the one in your screenshot) and then walks through setting up a call from nothing. For the field-by-field form and the full list of red messages, see [Tinara-How-To-Add-Lead-And-Set-Call.md](Tinara-How-To-Add-Lead-And-Set-Call.md).

**The one idea that explains everything:** Tinara is an AI that rings sales leads. Before it is allowed to ring anyone, the system checks the call is lawful and sensible. The panel is where you give it the facts it needs, and where it tells you what is stopping a call.

---

## 1. The lead panel, top to bottom

Click a lead in the list. A panel opens on the right. From the top:

| Box | What it is for | Do you need to touch it? |
|---|---|---|
| **Overview** | Business, contact, phone, stage, next action. Read-only summary | No |
| **Stage** | Where the lead is in the sales process: Screen, Qualify, Demo, Trial, Paid, Active, Lost | Only to correct it by hand |
| **Calling checks** | The safety checks for this phone number. Tells you why a call is or is not allowed | **Yes, once per lead** (the register check) |
| **Call** | Where you set up a call: time, type, reason | **Yes, to make Tinara ring** |
| **Handoff to Trade** | Records that a person has taken the lead over (demo agreed, offer accepted, and so on) | Only after a human conversation |
| **Trade account** | Links the lead to the business account they sign up for | Later, when they sign up |
| **History** | Everything that has happened to the lead, newest first | No, it is a record |

---

## 2. Stage (top box in your screenshot)

**Move to** and **Reason** change the lead's stage by hand. The reason needs 3 or more characters.

- It does **not** make a call. It only labels where the lead is.
- **Paid** and **Active** cannot be chosen here. Only the Trade account sets them, when the business actually pays.
- Tinara also moves the stage itself after a call (for example, "interested" moves Screen to Qualify). You rarely need this box.

---

## 3. Calling checks (the box you asked about)

This box answers one question: **"Is Tinara allowed to call this person right now?"**

### 3a. The coloured line at the top

In your screenshot it says:

> **On hold: it is outside the calling window for the contact's time zone.**

That is the system explaining why a call cannot go out **at this moment**. It is not an error and nothing is broken. Possible lines:

| Colour and wording | Meaning |
|---|---|
| Green, ready | Nothing is holding a call right now |
| **On hold: outside the calling window** | Right now is not an allowed calling time **in the contact's time zone** |
| On hold: public holiday | It is a public holiday where the contact is |
| On hold: release hold | A super admin has not yet released calling to real customers (test numbers still work) |
| On hold: opted out / on the register | The person must never be called |

**Why "outside the window" can show at 1:58 pm:** the window is measured in the **contact's** time zone, not yours. The pilot window is **weekdays 9am to 5pm, no Saturday, no Sunday**. If the contact's time zone is Perth, it is a different hour there. If the lead has no state time zone, holidays cannot be checked either. The yellow banner at the top of the Sales tab shows the current window. The banner is the rule that counts.

A hold on the **right now** line does **not** stop you saving a plan for a **later** time inside the window.

### 3b. The Do Not Call Register line

> Do Not Call Register: Not on the register, checked Wed, 9 Dec 2026, 1:58 pm (reference).

Australian law requires checking a number against the **Do Not Call Register** before a sales call. This line shows the newest check on record, when it was made, and the reference you typed.

- **No check on record** means a call cannot be approved.
- A check **goes stale** after 30 days. Save a new one.
- Authorised **test numbers** need no check.

### 3c. The register check form

The register wash itself happens **outside this page**, on the official service. The form only **records the result** so Tinara can see it.

| Field | What to choose or type |
|---|---|
| **Register check result** | **Not on the register**: clear to call. **On the register**: Tinara will never call. **Exempt (give the reason)**: the number is exempt; you must say why |
| **Where it came from** | The wash reference, or the exemption reason. At least 3 characters. In your screenshot it is empty, so **Save check** will refuse |

Press **Save check**. The newest check wins, so a mistake is fixed by saving a correct one. Only a scrambled version of the number is kept.

> In your screenshot the box is set to **Exempt**. Unless the number really is exempt, change it to **Not on the register** (after you have really done the wash). Do not choose Exempt just to get past the check.

### 3d. Record that they asked to stop

If the person says "do not call me again", press it, then **Yes, record the opt-out**. Tinara then never calls or messages them. It **cannot be undone from the page**.

---

## 4. Call (where you make Tinara ring)

Scroll to the **Call** section. If you do not see the form, a call is already waiting. Cancel or delete that one first.

| Field | What to do |
|---|---|
| **Call time** | Pick a date and time. Times are in the **lead's** zone |
| **Type of call** | First call, Book a demo, After a demo, and so on. The list depends on the stage |
| **How Tinara talks** | **Direct** (short) or **Consultative** (questions first). A default is filled in |
| **Reason for the call** | One required line, e.g. "First contact, plumber from our trade list" |
| **Things to mention** / **avoid** | Optional, up to 5 lines each |

Press **Save call plan**. The page saves it and immediately tries to schedule it:

- **Scheduled**: all checks passed. Tinara will ring at that time.
- **NOT SCHEDULED** plus a red message: the plan is saved but nothing will dial. Fix what the message says, then press **Schedule call**.

All checks run **again** at the moment the call is due.

---

## 5. Handoff to Trade

Used **after a human has spoken to the lead**. You record what happened so Tinara stops or carries on correctly. You can record only these:

| Choice | Meaning | Effect on Tinara |
|---|---|---|
| Demo agreed | They agreed to see a demo | Carries on |
| **Offer accepted** | They said yes (asks you to confirm first) | **Stops all calls and messages** |
| Manual review | A person must look at this lead | **Stops all calls and messages** |
| Closed | Finished | **Stops all calls and messages** |

Later states (billing verified, provisioning, live) are set by the system, not by hand. The provisioning request form appears only once billing is verified.

---

## 6. Trade account

- **Copy sign-up link** (top of the panel): send it to the prospect. The business they create is linked to this lead.
- **Already signed up? Find the business**: link a business that signed up without the link.
- Not part of setting a call.

---

## 7. Other panels on the Sales tab (outside the lead panel)

| Panel | Who | What it does |
|---|---|---|
| Yellow banner | Everyone | Current calling window and whether the **Release hold** is on |
| **Demo times** | Staff | Add or cancel the demo times Tinara may offer on a call |
| **Pilot controls** | Super admin | **Numbers** (how many calls led to completed demos), **Stop conditions** (pauses Tinara when something went wrong), **Release readiness** (checklist and sign-offs before real calling) |

---

## 8. Set up a call from nothing: the 8 steps

1. **Sales tab, Leads, Add lead.** Fill the 3 steps. The phone must be `+61` then the number without the leading 0 (0412 345 678 becomes `+61412345678`). Tinara calls Australian numbers only.
2. Open the lead. Pick the lead's **state time zone** (e.g. Melbourne) so holidays can be checked.
3. Do the **Do Not Call Register wash outside the page**.
4. In **Calling checks**, choose **Not on the register**, type the wash reference, press **Save check**.
5. Check the yellow banner for the calling window and the release hold.
6. In **Call**, pick a time inside the window, the call type, and a one-line reason.
7. Press **Save call plan**.
8. If it says **NOT SCHEDULED**, read the red message, fix it, press **Schedule call**. After the call, the result shows on the lead.

> "Next action" and "Due" on the Add lead form are only a to-do for the team. They never make Tinara call.

---

## 9. Why Tinara is not calling: quick answers

| What you see | Most likely cause | Fix |
|---|---|---|
| NOT SCHEDULED, "no Do Not Call Register check" | Step 4 not done | Save a check, press **Schedule call** |
| "outside the calling window" | Time or day not allowed in the contact's zone | Cancel, re-plan inside the banner's hours |
| "on hold until the release decision" | Release hold is on | A super admin must release calling. Test numbers still work |
| "has already been called today" | Limit is 1 a day and 3 a week | Pick a later day |
| Nothing at all happens | Plan was never scheduled, or Tinara is paused by a stop condition | Check the status on the call, and **Pilot controls, Stop conditions** |
| Phone number refused | Not `+61` format | Edit the lead's phone |
