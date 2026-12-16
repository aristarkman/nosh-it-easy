# Architecture rules
- GoHighLevel order contact synchronization uses a database outbox and authenticated one-time delivery nonces, so checkout is independent of provider availability.
- GoHighLevel sync reads explicit profile/subscriber consent, not automatically subscribed marketing contact rows; only consented channel identifiers are sent and existing GoHighLevel tags/opt-outs are not reset.
- Keep the homepage Lottie import browser-gated and normalize its CommonJS default wrapper before passing it to React.lazy, so bundler interop cannot crash the homepage.
- Gift cards are issued server-side only: the server picks the random 10-digit card number (prefix 8, Code 128), charges the card, and marks it paid; the printable card is reached by an unguessable view token, never by card number. Biyo has no gift card API, so paid cards wait in the admin "Load in Biyo" queue for staff to add funds manually.
