# Test Tinara from my lead to a paying customer

I have already created the lead **Sky Test Plumbing**. Follow the steps in order.

```
1 Call  ->  2 Demo  ->  3 Sign up  ->  4 Pay  ->  5 Active
Screen      Demo        Trial          Paid       Active
```

**Restart the backend and Trade first:** press `Ctrl+C` in each terminal, then `npm run dev`.

---

## Step 1. The call

Do **1A** to get a real call. If the phone does not ring, check "To make the phone ring" at the end, or use **1B**.

After the call, **refresh the Sales page** (F5) to see the new stage.

### 1A. Call me

In a second backend terminal run `npm run worker:sales:dev`. Start the voice bridge with `npm start`.

In **Sales**, click **Sky Test Plumbing** and go to **Test call**:

| Field | What to fill |
|---|---|
| Call time (date) | Today |
| Call time (time) | 5 minutes from now, in Melbourne time |
| Type of call | First call |
| How Tinara talks | Direct |
| Reason for the call | `Testing first call` |
| Things to mention | leave empty |
| Things to avoid | leave empty |

Press **Save call plan**. It shows **Scheduled**.

**What happens:** `+61359111402` rings **once**. Answer it. Tinara says who she is and why she is calling.

**What to say:** `Yes, I'm interested.`

**Result:** the lead moves to **Qualify**.

### 1B. No phone

On the lead, go to **Stage**:

| Field | What to fill |
|---|---|
| Move to | Qualify |
| Reason | `Testing without a call` |

Press **Change stage**.

---

## Step 2. The demo

A demo means a meeting time is booked with the person, so you can show them the product.

### 2A. Add a demo time

On the **Sales** page (close the lead), open **Demo times**:

| Field | What to fill |
|---|---|
| Start | Tomorrow 10:00 AM (a weekday) |
| Length | 30 minutes |

Press **Add time**. Add a second one at 10:30 AM. Tinara offers two times.

### 2B. Book it

**With the phone:** open the lead and plan another call.

| Field | What to fill |
|---|---|
| Call time | Today, 5 minutes from now |
| Type of call | Book a demo |
| How Tinara talks | Direct |
| Reason for the call | `Arrange demo` |

Press **Save call plan**. Tinara calls and offers two times. Say `10 AM is good`, then `Yes`. The lead moves to **Demo**.

**Without the phone:** go to **Stage**, set **Move to** = Demo, **Reason** = `Demo agreed`, press **Change stage**.

### 2C. Practice demo link (optional, skip it the first time)

During a call Tinara can email the person a practice copy of the product. This needs extra settings (see the end).

1. On the call say `Can you send me a link to try it?` and choose email.
2. Open the email on a **computer**.

| Field on the demo page | What to fill |
|---|---|
| The mobile number or email this link was sent to | `desktopsky98@gmail.com` |

3. Press **Open the demo**.
4. On the **Enquiry** tab press **Play the caller**, click the enquiry that appears, then press **Send reply**. Nothing is really sent.

---

## What to say on the phone

Tinara does not read a fixed script, so her words will differ a little. You can answer in your own words. You are the customer on these calls.

**Every call starts the same way:**

| Tinara | You say |
|---|---|
| Says she is Tinara, an AI assistant from BMS Pro Trade, and asks for Sky | `Yes, this is Sky.` |
| Asks if now is a good time | `Yes, I have a few minutes.` |

### Call 1: First call (stage Screen)

| Tinara | You say |
|---|---|
| Explains what BMS Pro Trade does and asks if it would be useful | `Yes, I'm interested. I miss calls when I'm on a job.` |
| Offers one thing to try | `That sounds useful.` |
| Asks or agrees the next step | `Yes, let's set up a demo.` |
| Offers two demo times | `The first one is good.` |
| Says the time back | `Yes, book it.` |
| Says it is booked and goodbye | `Thanks, bye.` |

**Result:** **Demo** (booked). If you stop after "I'm interested" and book nothing: **Qualify**.

### Call 2: Book a demo (stage Qualify)

Only needed if you did not book on call 1.

| Tinara | You say |
|---|---|
| Offers two demo times | `The first one is good.` |
| Says the time back and asks you to confirm | `Yes, book it.` |

**Result:** **Demo**.

### Call 3: After a demo (stage Demo)

| Tinara | You say |
|---|---|
| Asks what you thought of the demo | `I liked it. The quotes part was useful.` |
| Asks if you have questions | `How do I get started?` |
| Says a person will follow up | `Great, please send me the sign-up link.` |

**Result:** stays at **Demo**. Tinara does not send the sign-up link. You send it (Step 3).

### Call 4: Trial check-in (stage Trial, optional)

| Tinara | You say |
|---|---|
| Asks what is working | `The job list works well.` |
| Asks what is in the way | `I need help setting up quotes.` |
| Offers a person to help | `Yes please.` |

**Result:** stays at **Trial**.

### Call 5: Trial ending (stage Trial, optional)

| Tinara | You say |
|---|---|
| Asks what is stopping you continuing | `Nothing, I want to continue.` |
| May not know the price | `OK, please have someone contact me.` |

**Result:** stays at **Trial**. It becomes **Paid** only when you pay.

### Other things you can say on any call

| You say | What happens |
|---|---|
| `Call me back tomorrow at 2 PM.` | A follow-up is saved. You plan that call yourself |
| `No thanks, I'm not interested.` | The lead moves to **Lost** |
| `Please stop calling me.` | Your number goes on the **Do not call list**. Test this last |
| `How much does it cost?` | She has no price yet and offers a person |
| `I want a discount` or `I want a refund.` | A task is saved for a person to contact you |

For a **Promised call back** she does only what was promised. **Check back in** is for a Lost lead: say `Yes, tell me again` or `No thanks`.

---

## How to set a demo

**Way 1: Tinara books it on the call**

1. Before the call, open **Demo times** on the Sales page. Add two weekday times with **Start**, **Length** = 30 minutes, **Add time**.
2. Plan the call (**First call** or **Book a demo**).
3. On the call, say `Let's set up a demo`, pick a time and say `Yes, book it`.
4. Refresh the lead. It shows **Demo**, **Handoff to Trade** shows **Demo booked**, and the time is in **History**.
5. At that time, **you** meet the person and show the product. Tinara does not run this meeting.

**Way 2: you set it yourself, without a call**

1. Agree a time with the person yourself.
2. On the lead, under **Stage**: **Move to** = Demo, **Reason** = `Demo agreed for Tuesday 10 AM`, **Change stage**.
3. Meet them and show the product.

**After the demo:** plan the **After a demo** call if you want one, then press **Copy sign-up link** and send it to them.

---

## Step 3. They join my platform (Trial)

On the lead press **Copy sign-up link**. Send it to the person. For this test, open it yourself in a **private window**.

### Sign-up page 1: Business

| Field | What to fill |
|---|---|
| Business Name | `Sky Test Plumbing` |
| Business type | Plumbing |
| Business structure | Sole Trader |
| Business Logo, ABN, Business Address | leave empty |
| Registered for GST | off |
| State | VIC |
| Postcode | `3000` |
| Timezone | Melbourne |
| Business Phone (after +61) | `491 570 159` |
| Service areas | `Melbourne` |

`491 570 159` is a test number, so the welcome SMS reaches nobody. If it says the number is taken, use `491 570 158`.

### Sign-up page 2: Account

| Field | What to fill |
|---|---|
| Your Full Name | `Sky Tester` |
| Email Address | `desktopsky98+trade@gmail.com` |
| Password | your own, 8 or more characters |
| Confirm Password | the same |

### Sign-up page 3: Plan

Choose a plan that says **free trial included**. Submit.

### Activate the account

A welcome email arrives in `desktopsky98@gmail.com`. Press **Activate my account**.

| Field | What to fill |
|---|---|
| New password | your password |
| Confirm password | the same |

**Result:** refresh the lead in Sales. It shows **Trial**.

---

## Step 4. They pay (Paid)

A free trial blocks payment, so first end the trial on your test business.

1. Open the Firebase console, project `bmspro-trade`, **Firestore**, `businesses`.
2. Open your test business. Its id is shown on the lead under **Trade account**.
3. Change `trial_end` to yesterday. Save.
4. In the private window, reload and open **Subscription**. Choose to pay.

| Payment field | What to fill |
|---|---|
| Card number | `4242 4242 4242 4242` |
| Expiry | `12 / 30` |
| CVC | `123` |
| Name on card | `Sky Tester` |
| Country | Australia |

5. In Sales, open the lead, go to **Trade account**, press **Send events again**.

**Result:** the lead shows **Paid**.

---

## Step 5. Active

Active happens when they pay the second time, a month later. A script does it for the test.

1. In Firebase, on the same business, copy `stripeSubscriptionId` (it starts with `sub_`).
2. In the Trade folder, with Trade running:

```
node --env-file=.env.local scripts/send-test-renewal.mjs sub_XXXXXXXX
```

**Result:** it prints `200`. Refresh the lead. It shows **Active**.

---

## What I will receive

| Step | Phone calls | Messages |
|---|---|---|
| 1. First call | 1 (none if you use 1B) | None |
| 2. Book demo | 1 (none without the phone) | Demo link email only if you do 2C |
| 3. Sign up | 0 | 1 welcome email |
| 4. Pay | 0 | None expected |
| 5. Active | 0 | None expected |

No call happens unless you save a call plan.

---

## To make the phone ring

Add these to the voice bridge `.env`:

| Setting | What to fill |
|---|---|
| `BMSPRO_SALES_TRADE_OUTBOUND_ENABLED` | `true` |
| `BMSPRO_SALES_TRADE_CALLER_ID` | the number calls are made from |
| `BMSPRO_CALLBACK_AMI_USER` | Asterisk manager user |
| `BMSPRO_CALLBACK_AMI_SECRET` | Asterisk manager password |

Ask whoever runs your phone server for the last three. Add all four together, or the bridge will not start. You must be able to answer `+61359111402`.

## To make the demo link work (2C)

Add these to the backend `.env`, then restart:

```
AI_SALES_DEMO_BASE_URL=https://<your-tunnel-address>/demo
AI_SALES_MESSAGE_SENDER=live
AI_SALES_MESSAGE_TEST_EMAILS=desktopsky98@gmail.com
```

The tunnel (Cloudflare Tunnel or ngrok) must point to port 3001. Also copy `ZEPTOMAIL_URL`, `ZEPTOMAIL_SYSTEM_TOKEN` and `ZEPTOMAIL_SYSTEM_FROM_ADDRESS` from Trade `.env.local`.

**Careful:** that token also turns on other backend emails (onboarding review and Pink booking emails), which can reach real people. Use it only with a test database and remove it afterwards.

---

*Written from the code. These steps have not been run from start to end.*
