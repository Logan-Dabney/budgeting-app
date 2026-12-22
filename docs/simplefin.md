# SimpleFIN: link banks Plaid can't reach

[SimpleFIN Bridge](https://beta-bridge.simplefin.org/) is a separate service that gives read-only
access to many US banks. Use it for banks Plaid doesn't have, or instead of Plaid. It charges its own
small fee, which its site shows. You sign in to each bank on SimpleFIN's site; your bank password
never reaches this app.

## Link your banks

1. Make an account on SimpleFIN's site and connect your banks there.
2. Create an app connection there and copy its **setup token**.
3. In the app, open Settings > Accounts, tap **Bank not listed? Link with SimpleFIN**, paste the
   token and tap **Link**. A token works once.
4. Check what each account is. SimpleFIN doesn't say whether one is checking, a card or a loan, so
   the app guesses from its name. Tap an account to change it, and for a card or loan to enter its
   rate and payment.

**Don't link the same bank with Plaid and SimpleFIN.** Its balances and transactions would count twice.

To add another bank later, connect it on SimpleFIN's site. It shows up here at the next sync.

## What you get

- Checking, savings and cards bring in balances and transactions, up to 2 years back as far as the bank
  gives them. Loans, mortgages and investments bring in a balance only, not holdings or rates.
- SimpleFIN sends no categories. The app works them out from the words in each description and leaves
  the rest Uncategorized. Your auto-rules and choices win, as always.
- SimpleFIN updates about once a day and limits how often it can be asked. The app asks about twice a
  day by itself. **Sync** says so when it was asked less than an hour ago.

## When something changes

- **A bank needs you to sign in again**: the app shows what SimpleFIN says. Fix it on SimpleFIN's site.
- **"Is this an account you already have?"**: after you connect a bank again there, its accounts can
  come back as new ones. Say which account it is and it carries on with its history, without counting
  anything twice. The new one stays out of your totals until you answer,
  and if the old one works again later it stays out too, while the new one keeps coming.
- **"No longer sent by SimpleFIN"**: the account keeps its last balance, which still counts. If you
  closed it, tap it and **Remove account**.
- **SimpleFIN no longer accepts this connection**: create a new setup token and paste it in
  Settings > Accounts. Your accounts and transactions stay.
- **Unlink** removes every SimpleFIN bank and its transactions from the app. Remove the app
  connection on SimpleFIN's site too, to end its access there.

The access SimpleFIN gives is stored encrypted with `ENCRYPTION_KEY`, like Plaid's. It can only read.
