import { createCallLessons } from "./training.js";
import { createSupabasePlanFactsStore, currentFacts, SYDNEY_TODAY } from "../super-rag/facts.js";
import { publishedPriceList } from "../super-rag/price-list.js";
import { publishedFeatureFacts } from "../super-rag/feature-facts.js";
import { defaultSearchDependencies, searchSuperKnowledge } from "../super-rag/search.js";
import { getFirebaseBlueApp } from "../../db/firebase/firebase.blue.js";
import { createTradePaymentCatalogue } from "./trade-price-catalogue.js";
import { createSalesBridgeClient, type SalesBridgeClient } from "./bridge-client.js";
import { createDemoSlotsAdmin } from "./demo-slots-admin.js";
import { noCalendar, type DemoCalendar } from "./demo-calendar.js";
import { createGoogleCalendar, googleConfigFromEnv } from "./google-calendar.js";
import { createInternalCalendar } from "./internal-calendar.js";
import { createMicrosoftCalendar, microsoftConfigFromEnv } from "./microsoft-calendar.js";
import { createLiveMessageSender, messageSenderEnabled } from "./live-message-sender.js";
import { createSupabaseSlotStore } from "./slot-store.js";
import { salesConfig } from "./config.js";
import { costSettings } from "./costs.js";
import { createSupabaseCostStore } from "./cost-store.js";
import { createSupabaseOfferStore } from "./offer-store.js";
import { createSupabaseLeadMemoryStore } from "./lead-memory.js";
import { zeptoReminderMailer } from "./reminder-mail.js";
import { createSupabaseSalesRepository } from "./repository.js";
import { createSalesService } from "./service.js";
import { createSupabaseCallScriptRepository } from "./call-scripts-repository.js";
import { createCallScriptsService } from "./call-scripts-service.js";
import { createSupabaseCallRuleRepository } from "./call-rules-repository.js";

const slotStore = createSupabaseSlotStore();

/** Demo times staff add in Trade. Used only when AI_SALES_CALENDAR_PROVIDER=internal. */
const internalCalendar = createInternalCalendar({ store: slotStore, tenantId: () => salesConfig().tenantId, holdMinutes: () => salesConfig().demoHoldMinutes });
export const demoSlotsAdmin = createDemoSlotsAdmin({ store: slotStore, tenantId: () => salesConfig().tenantId });

/**
 * The calendar named by AI_SALES_CALENDAR_PROVIDER. A name whose credentials are missing gets the "none" calendar, which
 * offers and books nothing, so a half-set-up provider can never invent a time.
 */
function chooseCalendar(): DemoCalendar {
  const holdMinutes = () => salesConfig().demoHoldMinutes;
  const provider = salesConfig().calendarProvider;
  if (provider === "internal") return internalCalendar;
  if (provider === "google") { const google = googleConfigFromEnv(); return google ? createGoogleCalendar(google, { holdMinutes }) : noCalendar; }
  if (provider === "microsoft") { const microsoft = microsoftConfigFromEnv(); return microsoft ? createMicrosoftCalendar(microsoft, { holdMinutes }) : noCalendar; }
  return noCalendar;
}
const providerCalendar: DemoCalendar = {
  get name() { return chooseCalendar().name; },
  listSlots: input => chooseCalendar().listSlots(input),
  hold: input => chooseCalendar().hold(input),
  confirm: input => chooseCalendar().confirm(input),
  release: input => chooseCalendar().release(input),
};

/** Twice the usual number of passages, so an entry split into several passages, such as a price list, arrives whole. */
function searchTradeInformation(query: string) {
  const search = defaultSearchDependencies();
  return searchSuperKnowledge({ product: "trade", query }, { ...search, settings: { ...search.settings, topK: 8 } });
}

const salesRepository = createSupabaseSalesRepository();

/**
 * Editable call scripts (Sophie Inbox > Call scripts). Calls use a published script only while SALES_CALL_SCRIPTS_ENABLED=true;
 * with it off, or with nothing published, Tinara uses her built-in wording exactly as before.
 */
export const callScriptsService = createCallScriptsService({
  repository: createSupabaseCallScriptRepository(),
  rules: createSupabaseCallRuleRepository(),
  lessons: createCallLessons(),
  availableRoutes: () => [...salesConfig().verifiedRoutes],
  tenantId: () => salesConfig().tenantId,
  enabled: () => process.env.SALES_CALL_SCRIPTS_ENABLED === "true",
  // Optional: a number of milliseconds between 300 and 20000. Anything else keeps the default.
  ...(Number(process.env.SALES_CALL_SCRIPTS_DISPATCH_TIMEOUT_MS) >= 300 && Number(process.env.SALES_CALL_SCRIPTS_DISPATCH_TIMEOUT_MS) <= 20_000 ? { dispatchTimeoutMs: Number(process.env.SALES_CALL_SCRIPTS_DISPATCH_TIMEOUT_MS) } : {}),
  audit: async entry => salesRepository.insertAudit({ tenantId: entry.tenantId, leadId: null, actorType: "human", actorId: entry.actorId, action: entry.action, detail: entry.detail, createdAt: new Date().toISOString() }),
});

/**
 * The production wiring: Supabase storage, environment settings, Super RAG search for Trade, reminder email, the internal
 * demo calendar (used only when AI_SALES_CALENDAR_PROVIDER=internal) and, only when AI_SALES_MESSAGE_SENDER=live, a live
 * message sender (ZeptoMail and TextBee). Without that switch there is no sender and no link is ever reported as sent.
 */
export const salesService = createSalesService({
  repository: salesRepository,
  config: () => salesConfig(),
  callScripts: callScriptsService.runtime,
  searchKnowledge: searchTradeInformation,
  // Price questions get the whole published price list; the search answers only when there is no such entry.
  planInformation: async question => await publishedPriceList("trade").catch(() => null) ?? searchTradeInformation(question),
  featureFacts: async () => await publishedFeatureFacts("trade"),
  planFacts: async plan => currentFacts(await createSupabasePlanFactsStore().list(), SYDNEY_TODAY(new Date()), plan),
  // A price is quoted only when it was published in Command Center and agrees with Trade's plan record.
  priceCheck: {
    facts: () => createSupabasePlanFactsStore().list(),
    payment: createTradePaymentCatalogue({
      plans: async collection => {
        const app = getFirebaseBlueApp();
        if (!app) throw new Error("Trade's plans can not be read.");
        return (await app.firestore().collection(collection).get()).docs.map(doc => doc.data());
      },
    }),
  },
  // An offer reaches a call only after the server check (offer-check.ts). With none approved, every request goes to staff.
  offers: createSupabaseOfferStore(),
  costs: { store: createSupabaseCostStore(), settings: () => costSettings() },
  // Call memory is off unless AI_SALES_CALL_MEMORY=true. It is built from the saved call outcome; no model sees a transcript.
  ...(process.env.AI_SALES_CALL_MEMORY === "true" ? { memoryStore: createSupabaseLeadMemoryStore() } : {}),
  reminderMailer: zeptoReminderMailer,
  calendar: providerCalendar,
  ...(messageSenderEnabled() ? {
    messageSender: createLiveMessageSender({
      config: () => ({ live: messageSenderEnabled(), releaseHold: salesConfig().releaseHold }),
    }),
  } : {}),
});

export function defaultSalesBridge(): SalesBridgeClient | null {
  const config = salesConfig();
  return config.bridgeUrl && config.controlSecret ? createSalesBridgeClient({ baseUrl: config.bridgeUrl, controlSecret: config.controlSecret }) : null;
}
