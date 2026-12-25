# Delivery tracking

Monize can show **where the things you bought are**. It reads the shipping emails that reach your [Email Receipts](email-receipts.md) mailbox ("your order has shipped", "out for delivery", "delivered", "ready for pickup"), finds the purchase each one belongs to, and shows the package's progress beside that transaction. It follows orders you collect yourself too: a store pickup, or a parcel waiting at a post office or a parcel locker.

A delivery **never moves money** and never changes the transaction: it is a record kept beside the purchase.

Delivery tracking needs a connected Email Receipts mailbox (see [Email Receipts](email-receipts.md)). It reads the shop's and the carrier's emails; it does not call a carrier's website, and it does not tell you when a package arrives. Only the account owner sees it.

---

## How Monize Finds the Purchase

Every email the mailbox stores is read once for a status: **Order received**, **Ready to ship**, **With carrier**, **In transit**, **Out for delivery**, **Delivered**, **Ready for pickup** or **Picked up**. **With carrier** is the carrier collecting the package from the shop. **Picked up** means *you* have it. Monize recognizes the usual phrases in the languages the app supports, reads the subject first and the start of the body only when the subject says nothing, and ignores marketing ("Free shipping on orders over $50") and promises ("We'll email you when your order has shipped"). Only emails from about the last two months are read, so turning the feature on does not flood you with old orders.

An email that carries a status is then matched to a transaction, trying these in turn and stopping at the first that answers:

1. **A tracking number Monize already knows**, from an earlier email about the same package.
2. **The receipt**: the email is already linked to a transaction by [Email Receipts](email-receipts.md).
3. **The order number**: a transaction whose **Ref #** appears in the email's subject or text. This is the reliable key, so keep the order number in the **Reference Number** (**Ref #**) field of the transaction (the receipt reader fills it in when it can). It must be at least four characters and match as a whole word.
4. **The shop's website**: the email comes from the same website as a payee (put the shop's website on the payee), and one of that payee's recent transactions is the one the email is about. When the payee has several recent purchases, an "order received" email goes to the one nearest its date and a later status to the one that is still on its way; if Monize cannot tell, it leaves the email for you.

A carrier's email (UPS, Canada Post and so on) reaches a purchase only by the tracking number or the order number, never by the sender. An email that matches nothing waits in the Deliveries tab's [unmatched list](#unmatched-emails). If the email arrives before you have entered the purchase, Monize tries again after you create or edit a transaction, after an import or bank sync, and at the end of every mailbox poll. To try one email now, click **Reprocess** on it under **Email Receipts**: a match shows it as **Tracking**, linked to the purchase.

### Pickup orders

An order is a **pickup order** once an email says it is ready for pickup ("Your order is ready for pickup", "Your package has arrived at your pickup location", "waiting to be picked up"). A store, a post office and a parcel locker all count. Until that first email arrives, Monize cannot tell a pickup order from a shipped one, since "Thanks for your order" reads the same for both.

After an order was ready for pickup, an email that says it was "picked up" or "delivered" means you have it, so the order becomes **Picked up**. A "delivered" in the first six hours is taken as the carrier reporting the drop-off, and the order keeps waiting. Wording about a promotion ("Free in-store pickup on all orders") or a promise ("We'll email you when it is ready for pickup") reads nothing.

Many shops never send an email when you collect an order. A pickup order stays **Ready for pickup** until you click **Mark as picked up** on its card or on the dashboard widget. Monize never marks an order picked up by itself unless an email says so. If nothing is heard for 30 days it moves to **Past** as **No recent update**, still not picked up.

When part of an order waits at the store and the rest ships afterwards, the shipped parcel is a package of its own.

Emails read before pickup orders were added keep their old reading: a "ready for pickup" email read earlier shows nothing or the wrong status. Click **Reprocess** on such an email under **Email Receipts** to read it with the current rules. The same goes for an order confirmation that an older version read as shipped or delivered because it promised to email you later.

A transaction can have **several packages**, told apart by tracking number: an order whose first parcel ships as one number and the second as another shows two deliveries.

A status never moves backwards by itself: a late "shipped" email after "delivered" is recorded and the status stays **Delivered**. To move it back, remove the event that is wrong (see [In the Transaction Form](#in-the-transaction-form)).

---

## On the Transactions Page

A transaction with a tracked package shows a **status pill** beside its payee on the desktop register. On a phone it shows at Normal density, where the payee has a line of its own; at Compact and Dense it is left out so the payee name keeps its room. The pill shows the package that is least far along; with several packages it reads, for example, **1 of 2 received**, counting both delivered and picked up packages.

In the Pebble [UI style](settings-and-security.md#theme-and-colour-theme) the pill sits beside the payee on a phone as well, since Pebble gives the payee a line of its own at every width, and on a wide screen the side panel lists it as **Delivery** for the selected transaction.

![The Transactions page with a pill beside the payee of a purchase that is out for delivery](images/deliveries-register.png)

---

## In the Transaction Form

When Monize has matched a package to a transaction, a **Delivery** section sits at the top of its form; a transaction with no detected delivery shows no such section. The section has one stepper for each package, one dot for each step joined by lines, with the time under each step that was reached. A delivery has six steps and ends at **Delivered**. A store pickup has four: **Order received**, **Being prepared**, **Ready for pickup** and **Picked up**. A pickup from a post office or locker, which comes with a carrier, has six: **Order received**, **Ready to ship**, **With carrier**, **In transit**, **Ready for pickup** and **Picked up**. A step the emails skipped (shipped with no "ready to ship") is drawn as passed, with no time. Under each package are its events and where each came from: an email, an email read by the AI, or added by hand.

![The Delivery section at the top of the transaction form, with a stepper showing the package in transit and the events under it](images/deliveries-stepper.png)

- **Update status** adds a status by hand, with a time (empty means now), and a tracking number and carrier if you know them. Choose **Picked up** once you have collected an order.
- **Stop tracking** ends a package: the emails it was built from are set aside and not matched again on their own, and the events you entered by hand are deleted. Use it for an order that will never ship, such as a subscription or a download. **Reprocess** on one of those emails under **Email Receipts** reads it again.
- The remove button beside an event deletes it (an email event is set aside, not matched again) and the status moves back to what the remaining events say.

Deliveries are not offered on a transaction in a shared account or while acting for someone else, and a transaction that has deliveries cannot be moved into a shared account until you stop tracking them.

---

## The Deliveries Tab

Every tracked package is on the **Deliveries** tab of **Tools > Email Receipts**.

![The Deliveries tab: coloured tiles counting the packages, including one ready for pickup, a donut of the packages on the way by status, the average time in each status, and the package cards below](images/deliveries-tab.png)

- **The tiles** at the top count the packages **Awaiting shipment** (order received or ready to ship), **In transit** (with the carrier or in transit), **Out for delivery**, **Ready for pickup** and **Received, last 30 days** (delivered or picked up). **Needs attention** adds the packages with no recent update to the [unmatched emails](#unmatched-emails); if the unmatched emails could not be loaded it shows a dash rather than a number. Each status keeps the same colour on the tiles, the charts, the cards and the pills.
- **Packages on the way by status** is a donut of the packages not yet received, each slice named beside it with its count and share.
- **Average time in each status** shows how long your delivered packages stayed in each status, and how many days they took on average from the first email to delivery. Pickup orders are left out of these averages, since the wait depends on when you go.
- **Packages** lists the packages under two tabs. **Current** lists the packages on the way, with the orders **Ready for pickup** first, and **Past** the delivered and picked up ones, and those marked **No recent update**: a package that is not delivered or picked up and has had no new email for 30 days. An order confirmation for something that never ships ends up there; **Stop tracking** in the transaction removes it. The pill on the register keeps showing its last status.

Each package card shows the payee, the date and amount of the purchase and its status, then the same stepper and event list as the [transaction form](#in-the-transaction-form), with the time the package spent in each status beside the email that started it. A card also shows the total time: **Delivered in 4d 3h**, **Picked up after 4d 3h**, or, for an order waiting at the counter, **Waiting for you for 2d 1h**. A waiting order has a **Mark as picked up** button. Click the payee to open the transaction, where you can update the status or stop tracking.

If nothing is tracked yet, the tab says so and links here. If the packages could not be loaded, it says so with **Try Again** rather than showing an empty list.

### Unmatched Emails

Below the packages, **Unmatched emails** lists the delivery emails Monize read a status from but could not match, with the sender and what it reads as. Choose the purchase from the list of likely ones and click **Link**, or click **Dismiss** if the email is not about anything of yours. A dismissed email is not matched again on its own; **Reprocess** on it under **Email Receipts** reads it again. A linked email can be moved to another purchase later from the transaction form.

---

## The Dashboard Widget

**Deliveries** is an optional widget. Add it from the dashboard: click the **Customize** gear, then **Add Widget**, choose it and click **Done** (see [Dashboard](dashboard.md#customizing-your-dashboard)). It shows the packages on the way, with the orders ready for pickup first, then the most recently received, and leaves out those with no recent update. A waiting order has a **Mark as picked up** button in its row. Its title opens the [Deliveries tab](#the-deliveries-tab).

---

## When the Emails Say Nothing Clear

Monize reads status with fixed phrase rules first. When they read nothing, an email can be passed to the AI, but only when all of these hold:

- the email's sender is a known carrier, or Monize found a purchase it could belong to (an order number that matches, or the shop's own recent transactions);
- the mailbox's **AI mode** is not **Off** (see [Mailbox Settings](email-receipts.md#mailbox-settings));
- an AI provider is configured and can answer, and the poll's AI allowance is not used up.

A newsletter from a sender that is none of your payees never reaches the AI, so it costs nothing. The AI answers with one of the eight statuses or "none", and its events say they were read by the AI. If the AI is off and the rules read nothing, the email appears nowhere and the purchase is not tracked. Entering the order number in the transaction's **Ref #** is the surest way to let Monize match the next email from the shop or the carrier.

---

## Backups

Deliveries and every status change, including the ones you entered by hand, are **included in backups**, so a package's history does not depend on the shipping emails still being in the mailbox. Restored on the same server, each status links back to its email if you still have it; restored anywhere else, the history comes back without the emails. Shipping emails that arrived after the backup was taken are read again on the next mailbox check.

A backup made before this version does not hold deliveries; restoring one rebuilds them from the emails still stored, from about the last two months.

---

## Related

- [Email Receipts](email-receipts.md) -- the mailbox the shipping emails are read from, the order number on the transaction, and the Deliveries tab
- [Transactions](transactions.md) -- the register, the **Reference Number** field and the transaction form
- [Dashboard](dashboard.md) -- adding optional widgets
