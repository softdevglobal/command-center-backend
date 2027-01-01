# How to test Tinara's settings and place a test call

Two places are used:

- **Command Center**, then **Training Centre**: how Tinara talks.
- **BMS Pro Trade**, then **Sales**: the leads and the calls.

## What actually changes a real call

| Screen | Changes real calls? |
|---|---|
| Call types | Yes, after you publish, if call scripts are switched on |
| Rules (advanced) | Yes, after you publish, if call scripts are switched on |
| Coaching lessons | Yes, when Active, if call scripts and lessons are switched on |
| Discovery questions | **No.** It is saved but not yet connected to calls |
| Demo matching | **No.** It is a practice screen only |

If a screen says "calls do not use them yet", the switch is off on the server.

---

## Test 1. Discovery questions

Training Centre, **Call scripts and rules**, **Discovery questions**. Use a test campaign so real ones are not touched.

| Field | Type this |
|---|---|
| Profile ID | `test_profile` |
| Fact set ID | `test_facts` |
| Policy version | `DISCOVERY-V1` |
| Campaign ID | `test_campaign` |
| Permission question | `Can I ask you a couple of quick questions?` |
| Maximum questions | 3 |
| Need ID (question 1) | `need_missed_calls` |
| Approved demo route | `missed_calls` |
| Question | `What happens when you miss a call while you are on a job?` |
| Why are you changing this? | `Testing the editor` |

1. The **Preview** box shows your question with `→ demo missed_calls`.
2. Press **Save draft**. You should see "Draft v1 saved. It is not used on calls."
3. Press **Publish version**. You should see that it was published and is not connected to live calls yet.

Check the errors too:

| Try this | Expected |
|---|---|
| Need ID `missed calls` | Asks for the format `need_missed_calls` |
| Two questions with the same Need ID | "each need ID must be unique" |
| Question text `Hi` | The prompt must be 5 to 300 characters |

If the demo list is empty, no demo route is switched on for the server (`AI_SALES_VERIFIED_ROUTES`).

---

## Test 2. Demo matching

This screen uses **made-up** details. It does not call anyone, book anything or change a lead.

It shows which demo a need would lead to. A demo is picked only when all three are true:

1. The need is **CONFIRMED** (the person said it), not guessed.
2. Exactly **one** published question has the same Need ID.
3. That question's demo is switched on for the server.

Choose **Published campaign** = `sample_trade_pilot` or `test_campaign`.

| Step | Do this | Expected |
|---|---|---|
| 1 | Test need = **Sample confirmed need** | "Matched one approved demo: Catch a missed enquiry" |
| 2 | Press **Simulate chosen** | Chosen is recorded |
| 3 | Press **Simulate link opened** | Visited is recorded |
| 4 | Press **Simulate completed** | Completed is recorded |
| 5 | Press **Simulate booked** | Booked is recorded |
| 6 | Press **Reset sample** | All four say "Not recorded" |
| 7 | Test need = **Same sample need marked inferred** | "No demo selected" |

The four results are separate: opening a demo link is not the same as finishing it or booking a time.

---

## Test 3. Call types

**Call scripts and rules**, **Call types**.

1. Choose a call type, for example the first call.
2. In **Opening line**, type: `Hi, this is Tinara, an AI assistant from BMS Pro Trade. Is now a good time for a quick chat?`
3. Read the **Preview**.
4. Fill in **Why are you changing this?**, press **Save draft**, then **Publish**.
5. The list on the left shows **Customised**.

To undo it, press **Reset to default**, save and publish again.

---

## Test 4. Rules (advanced)

These decide what Tinara promises to real customers. Change them only when needed.

1. Choose a rule. Press **Copy the built-in text to edit**.
2. Make a small change. Keep everything listed under **Your text must still**.
3. Fill in the reason and press **Save draft**.
4. Press **Compare with the built-in text**.
5. Type `PUBLISH` and press **Publish**.

To undo it, press **Reset to built-in**, then save, compare and publish again.

---

## Test 5. Coaching lessons

1. In Trade: **Sales**, coaching, **New lesson**.

| Field | Type this |
|---|---|
| Lesson title | `Busy caller` |
| What went wrong? | `Tinara kept talking when the person was busy` |
| Proposed lesson | `If the person says they are busy, offer to call back and ask for a good time.` |

2. Press **Save draft**, then **Send to Training Centre**.
3. In Command Center: **Training Centre**, **Coaching lessons**, **Refresh lessons**. It is under **Waiting**.
4. Press **Publish to Tinara**. It moves to **Active**.

Do not put prices, offers, links or long numbers in a lesson. Publishing is refused.

To test deleting: send a second test lesson, press **Reject** and give a reason, open **Rejected**, press **Delete**. This also removes it from Trade Coaching and cannot be undone.

---

## Place a test call

**Call only your own phone, or a person who agreed to the test.**

### Step 1. Publish your settings first

Publish any call type, rule or lesson **before** you schedule the call. Drafts are not used.

### Step 2. Add the lead

Trade, **Sales**, **Add lead**.

| Field | Example |
|---|---|
| Business name | `Test Plumbing` |
| Service area | `Melbourne VIC` |
| Business time zone | Melbourne |
| Contact name | Your name |
| Phone | Your number as `+614XXXXXXXX` (drop the first 0) |

### Step 3. Record the Do Not Call check

Open the lead, **Calling checks**.

| Field | What to enter |
|---|---|
| Register check result | The real result of the check |
| Where it came from | The check reference, or the reason it is exempt |

Press **Save check**. Every number needs this, including test numbers.

### Step 4. Schedule the call

In the lead, **Call** section.

| Field | Example |
|---|---|
| Call time | 5 to 10 minutes from now, in the lead's time zone |
| Type of call | First call (use the type you customised) |
| How Tinara talks | Direct |
| Reason for the call | `Testing the first call` |

Press **Save call plan**. It must show **Scheduled**. If it shows **NOT SCHEDULED**, read the red message.

### Step 5. Answer the phone

| Tinara | You can say |
|---|---|
| Says who she is and asks if now is a good time | `Yes, I have a few minutes.` |
| Asks about your work | `I miss calls when I am on a job.` |
| Offers a demo or next step | `Yes, that sounds useful.` |

Her words will differ a little each time.

### Step 6. Check the result

Refresh the Sales page and open the lead. Check **How it went** and the lead's stage. Check that your published opening line and lesson were followed.

---

## If the call does not happen

| Message or problem | What to do |
|---|---|
| Calls are on hold until the release decision | The owner must release calling |
| Calls to phone numbers are not switched on | A developer must switch it on |
| Public holiday | Pick another day. **1 January is a holiday** |
| Holiday dates for the year are not confirmed | A super admin confirms the 2027 holidays |
| Outside calling hours | The normal pilot hours are weekdays 9am to 5pm, in the lead's time zone |
| No Do Not Call Register check, or it is too old | Save a new check (it lasts 30 days by default) |
| Called too many times | By default: 1 call a day and 3 a week for each lead |
| Shows Scheduled but the phone does not ring | Check that the sales worker and the voice bridge are running |

After you fix the problem, press **Schedule call**.

The yellow banner on the Sales page shows which calling hours are in force now. That banner is the rule that counts.

### Server settings (for the developer)

A real call needs: `AI_SALES_RELEASE_HOLD=false` with `AI_SALES_RELEASE_AUTH_REF` (the owner's written approval), `AI_SALES_TRADE_ANY_NUMBER_ENABLED=true`, `AI_SALES_TRADE_OUTBOUND_ENABLED=true`, `AI_SALES_WORKER_ENABLED=true`, and the voice bridge connected.

For scripts and lessons: `SALES_CALL_SCRIPTS_ENABLED=true` on the backend and the voice bridge, and `SALES_COACHING_LESSONS_ENABLED=true` on the backend.
