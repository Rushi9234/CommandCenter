# CommandCenter — Free-to-Paid Upgrade Pivot Guide

> **Purpose**: Build every external integration and infrastructure layer behind a clean **Provider / Adapter interface** so the app runs **100% Free** today, and any single capability can be upgraded to a **Pro / Paid** provider later without rewriting business logic.

---

## Mandatory AI Protocol When Upgrading

Whenever the user says **"upgrade to paid"**, **"convert to pro"**, or **"switch to paid services"**, the AI **MUST NOT** automatically change everything. Instead, the AI **MUST explicitly ask the user**:

> *"Which of the following Free → Paid upgrades do you want to activate right now?"*
> 1. **Email Delivery**: `ResendFreeProvider` / `ConsoleEmailProvider` → `ResendPro` / `Postmark` / `SendGrid`
> 2. **Mobile Messaging Bot**: `TelegramBotProvider` (Free) → `WhatsAppCloudProvider` / `TwilioWhatsAppProvider` (Paid + Meta Business Verification)
> 3. **Mobile Push**: `WebPushVapidProvider` (Free PWA) → `FcmNativePushProvider` / `APNs` (Native Mobile App)
> 4. **SMS / Phone OTP**: `DisabledSmsProvider` / `ConsoleSmsProvider` → `Msg91SmsProvider` / `TwilioSmsProvider` (Paid)
> 5. **Billing & Subscriptions**: `FreeTierBillingProvider` (All free) → `RazorpayBillingProvider` / `StripeBillingProvider` (Paid Cohort & Incubator plans)
> 6. **File / Avatar Storage**: `PostgresAvatarStorage` (Free DB BYTEA) → `VercelBlobPro` / `CloudflareR2` / `AWS S3`
> 7. **Database / Hosting**: Neon Free + Vercel Hobby → Neon Launch/Scale + Vercel Pro

---

## Provider Pivot Matrix (Already Built vs. To-Be-Built)

| Capability | Interface / Factory | Free Provider (Launch Default) | Paid Upgrade Provider | Env Switch |
| :--- | :--- | :--- | :--- | :--- |
| **Email** | `emailProviderFactory.ts` *(exists)* | `ConsoleEmailProvider` / `ResendEmailProvider` (Free 3k/mo) | `ResendEmailProvider` (Pro) / `SmtpEmailProvider` (Postmark/SES) | `EMAIL_PROVIDER=resend` |
| **SMS OTP** | `smsProviderFactory.ts` *(exists)* | `DisabledSmsProvider` / `ConsoleSmsProvider` | `Msg91SmsProvider` / `TwilioSmsProvider` | `SMS_PROVIDER=msg91` |
| **AI Assistant** | `aiProviderFactory.ts` *(exists)* | `GroqProvider` (Free tier) | `GeminiProvider` / `OpenAIProvider` (Paid tier) | `AI_PROVIDER=groq` |
| **Rate Limiter** | `rateLimitProviderFactory.ts` *(exists)* | `ExpressRateLimitProvider` + `PostgresRateLimitStore` | `RedisRateLimitStore` (Upstash Pro) | `RATE_LIMIT_PROVIDER=postgres` |
| **Realtime SSE** | `realtimeProviderFactory.ts` *(exists)* | `PostgresRealtimeProvider` (Polling + `realtime_events`) | `RedisPubSubRealtimeProvider` / `Ably` / `Pusher` | `REALTIME_PROVIDER=postgres` |
| **Bot Alerts** | `botNotificationFactory.ts` *(to build in P1)* | `TelegramBotProvider` + `DiscordWebhookProvider` (100% Free) | `WhatsAppCloudProvider` (Meta Business Paid) | `BOT_PROVIDER=telegram` |
| **Mobile Push** | `pushProviderFactory.ts` *(to build in P0)* | `WebPushVapidProvider` (PWA Web Push, 100% Free) | `FcmPushProvider` (Native Android/iOS) | `PUSH_PROVIDER=webpush` |
| **Billing** | `billingProviderFactory.ts` *(to build in P2)* | `FreeTierBillingProvider` (No-op / Free limits) | `RazorpayBillingProvider` / `StripeBillingProvider` | `BILLING_PROVIDER=stripe` |

---

## Rules for Future Implementation
1. **Never import a paid SDK directly inside a service** (`projects.service.ts`, `teams.service.ts`, `notifications.service.ts`). Always call the factory interface.
2. **All paid providers must degrade gracefully** when credentials are missing (matching `DisabledSmsProvider` and `ConsoleEmailProvider`).
3. **Zero schema rewrites on upgrade**: Store integration configs in generic `user_integrations` / `team_integrations` tables keyed by `provider` (`github`, `google_calendar`, `discord`, `slack`, `telegram`, `whatsapp`).
