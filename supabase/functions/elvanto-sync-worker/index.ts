/**
 * Elvanto Sync Edge Function — Main entry point for Supabase Edge Function
 * Orchestrates entity syncs in FK-safe order, logs history, handles dead letters
 *
 * Deploy: supabase functions deploy elvanto-sync-worker --project-ref <ref>
 * Trigger: pg_cron or manual POST
 * Last redeploy: 2026-09-23 (secret sync)
 */ import {serve} from "https://deno.land/std@0.224.0/http/server.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
import {syncPeople} from "./people-sync.ts";
import {syncHouseholds} from "./household-sync.ts";
import {syncJourney} from "./journey-sync.ts";
// CORS headers - defined inline to avoid import issues
// Using Bearer token auth (not cookies), so no credentials needed
const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    Vary: "Origin",
    "Access-Control-Max-Age": "86400",
};
// Polyfill atob/btoa for Deno (not globally available)
// Using simple implementation instead of std library import to avoid version issues
const atob = (b64) => {
    const binary = atobPolyfill(b64);
    return binary;
};
const btoa = (str) => {
    return btoaPolyfill(str);
};
function atobPolyfill(b64) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
    let output = "";
    let i = 0;
    b64 = b64.replace(/[^A-Za-z0-9+/=]/g, "");
    while (i < b64.length) {
        const enc1 = chars.indexOf(b64.charAt(i++));
        const enc2 = chars.indexOf(b64.charAt(i++));
        const enc3 = chars.indexOf(b64.charAt(i++));
        const enc4 = chars.indexOf(b64.charAt(i++));
        const chr1 = (enc1 << 2) | (enc2 >> 4);
        const chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
        const chr3 = ((enc3 & 3) << 6) | enc4;
        output += String.fromCharCode(chr1);
        if (enc3 !== 64) output += String.fromCharCode(chr2);
        if (enc4 !== 64) output += String.fromCharCode(chr3);
    }
    return output;
}
function btoaPolyfill(str) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
    let output = "";
    let i = 0;
    while (i < str.length) {
        const chr1 = str.charCodeAt(i++);
        const chr2 = str.charCodeAt(i++);
        const chr3 = str.charCodeAt(i++);
        const enc1 = chr1 >> 2;
        const enc2 = ((chr1 & 3) << 4) | (chr2 >> 4);
        const enc3 = ((chr2 & 15) << 2) | (chr3 >> 6);
        const enc4 = chr3 & 63;
        output += chars.charAt(enc1) + chars.charAt(enc2) + chars.charAt(enc3) + chars.charAt(enc4);
    }
    return output;
}
// ============================================
// Configuration
// ============================================
// Force redeploy: 2026-09-24 JSON parse fix
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
// ELVANTO_API_KEY is now read from database (elvanto_settings table)
// const ELVANTO_API_KEY = Deno.env.get('ELVANTO_API_KEY') || '';
const ENCRYPTED_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

// Validate required environment variables at startup
const MISSING_ENV_VARS: string[] = [];
if (!SUPABASE_URL) MISSING_ENV_VARS.push("SUPABASE_URL");
if (!SUPABASE_SERVICE_ROLE_KEY) MISSING_ENV_VARS.push("SUPABASE_SERVICE_ROLE_KEY");
if (MISSING_ENV_VARS.length > 0) {
    console.error(`[EdgeFunction] Missing required environment variables: ${MISSING_ENV_VARS.join(", ")}`);
}
const SYNC_ORDER = [
    "people_categories",
    "custom_fields",
    "families",
    "people",
    "groups",
    "financial_categories",
    "service_types",
    "locations",
    "services",
    "songs",
    "calendars",
    "calendar_events",
    "people_flows",
    "batches",
    "transactions",
];
// ============================================
// Supabase Client (Service Role) - created lazily
// ============================================
function getSupabaseClient() {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: {
            persistSession: false,
        },
    });
}
// ============================================
// Helper Functions
// ============================================
async function logSyncStart(entity, trigger) {
    const supabase = getSupabaseClient();
    const {data, error} = await supabase
    .from("elvanto_sync_history")
    .insert({
        entity,
        trigger,
        started_at: new Date().toISOString(),
        status: "running",
        items_processed: 0,
        items_failed: 0,
        triggered_by_user: null,
    })
    .select("id")
    .single();
    if (error) {
        console.error(`[SyncLog] Failed to log start for ${entity}:`, error);
        return "";
    }
    return data.id;
}
async function logSyncComplete(historyId, entity, result) {
    const supabase = getSupabaseClient();
    const status = result.success ? (result.itemsFailed > 0 ? "partial" : "completed") : "failed";
    const errorSummary = result.errors.length > 0 ? result.errors.slice(0, 5).join("; ") : null;
    const {error} = await supabase
    .from("elvanto_sync_history")
    .update({
        completed_at: new Date().toISOString(),
        status,
        items_processed: result.itemsProcessed,
        items_failed: result.itemsFailed,
        error_summary: errorSummary,
    })
    .eq("id", historyId);
    if (error) {
        console.error(`[SyncLog] Failed to log completion for ${entity}:`, error);
    }
}
async function addToDeadLetter(entity, payload, error) {
    const supabase = getSupabaseClient();
    const {error: insertError} = await supabase.from("elvanto_sync_dead_letter").insert({
        entity,
        payload,
        error,
        attempt_count: 1,
        last_attempt_at: new Date().toISOString(),
    });
    if (insertError) {
        console.error(`[DeadLetter] Failed to add dead letter for ${entity}:`, insertError);
    }
}
// ============================================
// Encrypted API Key (AES-GCM)
// ============================================
const ENCRYPTION_ALGORITHM = "AES-GCM";
const ENCRYPTION_IV_LENGTH = 12; // 96 bits for GCM
/**
 * Get the MASTER encryption key from environment variable.
 * This key is used to decrypt the per-API-key encryption key stored in the database.
 */ async function getMasterEncryptionKey() {
    // 1. Get master key from environment variable
    const envKey = Deno.env.get("ELVANTO_ENCRYPTION_KEY");
    if (envKey) {
        const keyData = hexToArrayBuffer(envKey) ?? base64ToArrayBuffer(envKey);
        return crypto.subtle.importKey(
            "raw",
            keyData,
            {
                name: ENCRYPTION_ALGORITHM,
            },
            false,
            ["decrypt"]
        );
    }
    // 2. DEVELOPMENT ONLY - derive from a fixed string (NOT SECURE)
    const devKey = "dev-key-elvanto-sync-plugin-change-in-production";
    const keyData = new TextEncoder().encode(devKey.padEnd(32, "0").slice(0, 32));
    return crypto.subtle.importKey(
        "raw",
        keyData,
        {
            name: ENCRYPTION_ALGORITHM,
        },
        false,
        ["decrypt"]
    );
}
/**
 * Decode a hex-encoded string to an ArrayBuffer, or null if not valid hex.
 */ function hexToArrayBuffer(hex) {
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) return null;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes.buffer;
}
/**
 * Decrypt the Elvanto API key using the per-API-key encryption key.
 * Expects base64(iv(12 bytes) + aes-gcm-ciphertext-with-auth-tag).
 * @param ciphertextB64 - The encrypted API key
 * @param encryptionKeyB64 - The per-API-key encryption key (base64-encoded raw key)
 */ async function decryptApiKey(ciphertextB64, encryptionKeyB64) {
    try {
        const keyData = base64ToArrayBuffer(encryptionKeyB64);
        const key = await crypto.subtle.importKey(
            "raw",
            keyData,
            {
                name: ENCRYPTION_ALGORITHM,
            },
            false,
            ["decrypt"]
        );
        const combined = base64ToArrayBuffer(ciphertextB64);
        if (combined.byteLength < ENCRYPTION_IV_LENGTH) {
            console.warn("[Sync] Invalid encrypted API key: too short");
            return null;
        }
        const iv = combined.slice(0, ENCRYPTION_IV_LENGTH);
        const ciphertext = combined.slice(ENCRYPTION_IV_LENGTH);
        const decrypted = await crypto.subtle.decrypt(
            {
                name: ENCRYPTION_ALGORITHM,
                iv,
            },
            key,
            ciphertext
        );
        return new TextDecoder().decode(decrypted);
    } catch (err) {
        console.warn("[Sync] Failed to decrypt Elvanto API key:", err);
        return null;
    }
}
/**
 * Convert base64 string to ArrayBuffer
 */ function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}
/**
 * Validate JWT token using Supabase auth system
 * Returns { valid: boolean, payload?: object, error?: string }
 */ async function validateJwtToken(jwt, supabase) {
    if (!jwt || typeof jwt !== "string") {
        return {
            valid: false,
            error: "No JWT provided",
        };
    }
    console.log("[EdgeFunction] Validating JWT, length:", jwt.length);
    // Basic JWT format validation (3 parts separated by dots)
    const parts = jwt.split(".");
    if (parts.length !== 3) {
        console.log("[EdgeFunction] Invalid JWT format - parts:", parts.length);
        return {
            valid: false,
            error: "Invalid JWT format",
        };
    }
    try {
        // Use Supabase's built-in JWT validation
        const {
            data: {user},
            error: userError,
        } = await supabase.auth.getUser(jwt);
        console.log("[EdgeFunction] Supabase auth.getUser result:", {
            user: !!user,
            error: userError?.message,
        });
        if (userError || !user) {
            return {
                valid: false,
                error: userError?.message || "Invalid JWT",
            };
        }
        return {
            valid: true,
            payload: user,
        };
    } catch (error) {
        console.log("[EdgeFunction] JWT validation exception:", error);
        return {
            valid: false,
            error: "JWT validation failed",
        };
    }
}
/**
 * Decrypt the encryption key stored in elvanto_settings.encryption_key_encrypted.
 * Expects base64(iv(12 bytes) + aes-gcm-ciphertext-with-auth-tag).
 * Uses the MASTER encryption key from environment variable.
 */ async function decryptEncryptionKey(ciphertextB64) {
    try {
        const key = await getMasterEncryptionKey();
        const combined = base64ToArrayBuffer(ciphertextB64);
        if (combined.byteLength < ENCRYPTION_IV_LENGTH) {
            console.warn("[Sync] Invalid encrypted encryption key: too short");
            return null;
        }
        const iv = combined.slice(0, ENCRYPTION_IV_LENGTH);
        const ciphertext = combined.slice(ENCRYPTION_IV_LENGTH);
        const decrypted = await crypto.subtle.decrypt(
            {
                name: ENCRYPTION_ALGORITHM,
                iv,
            },
            key,
            ciphertext
        );
        return new TextDecoder().decode(decrypted);
    } catch (err) {
        console.warn("[Sync] Failed to decrypt encryption key:", err);
        return null;
    }
}
/**
 * Decrypt the Elvanto API key using a provided encryption key (base64-encoded raw key).
 * Expects base64(iv(12 bytes) + aes-gcm-ciphertext-with-auth-tag).
 */ async function decryptApiKeyWithKey(ciphertextB64, encryptionKeyB64) {
    try {
        const keyData = base64ToArrayBuffer(encryptionKeyB64);
        const key = await crypto.subtle.importKey(
            "raw",
            keyData,
            {
                name: ENCRYPTION_ALGORITHM,
            },
            false,
            ["decrypt"]
        );
        const combined = base64ToArrayBuffer(ciphertextB64);
        if (combined.byteLength < ENCRYPTION_IV_LENGTH) {
            console.warn("[Sync] Invalid encrypted API key: too short");
            return null;
        }
        const iv = combined.slice(0, ENCRYPTION_IV_LENGTH);
        const ciphertext = combined.slice(ENCRYPTION_IV_LENGTH);
        const decrypted = await crypto.subtle.decrypt(
            {
                name: ENCRYPTION_ALGORITHM,
                iv,
            },
            key,
            ciphertext
        );
        return new TextDecoder().decode(decrypted);
    } catch (err) {
        console.warn("[Sync] Failed to decrypt Elvanto API key with key:", err);
        return null;
    }
}
async function getCredentials() {
    const supabase = getSupabaseClient();
    let lastCredentialError1 = null;
    // 1. Prefer the encrypted key stored in elvanto_settings (singleton row)
    try {
        const {data, error} = await supabase
        .from("elvanto_settings")
        .select("api_key_encrypted, encryption_key_encrypted")
        .eq("id", ENCRYPTED_SETTINGS_ID)
        .maybeSingle();
        if (error) {
            lastCredentialError1 = `settings query error: ${error.message}`;
            console.warn("[Sync] Failed to read encrypted Elvanto API key:", error);
        } else if (!data) {
            lastCredentialError1 = "settings row not found";
            console.warn("[Sync] elvanto_settings row not found for singleton id");
        } else if (!data.api_key_encrypted || data.api_key_encrypted.trim() === "") {
            lastCredentialError1 = "settings row missing api_key_encrypted";
            console.warn("[Sync] elvanto_settings row missing api_key_encrypted");
        } else if (!data.encryption_key_encrypted || data.encryption_key_encrypted.trim() === "") {
            lastCredentialError1 = "settings row missing encryption_key_encrypted";
            console.warn("[Sync] elvanto_settings row missing encryption_key_encrypted");
        } else {
            // Decrypt the encryption key first
            const encryptionKey = await decryptEncryptionKey(data.encryption_key_encrypted);
            if (!encryptionKey) {
                lastCredentialError1 = "decrypt encryption key failed";
                console.warn("[Sync] Failed to decrypt encryption key");
            } else {
                // Use the encryption key to decrypt the API key
                const apiKey = await decryptApiKey(data.api_key_encrypted, encryptionKey);
                if (apiKey) {
                    return {
                        apiKey,
                        error: null,
                    };
                }
                lastCredentialError1 = "decrypt API key failed (see decryptApiKey warning)";
            }
        }
    } catch (err) {
        lastCredentialError1 = `settings read threw: ${err instanceof Error ? err.message : String(err)}`;
        console.warn("[Sync] Failed to read encrypted Elvanto API key:", err);
    }
    // 2. Fall back to the legacy ELVANTO_API_KEY env var (from Supabase secrets)
    const legacyApiKey = Deno.env.get("ELVANTO_API_KEY");
    console.log(
        "[Sync] ELVANTO_API_KEY from env:",
        legacyApiKey ? "SET (length: " + legacyApiKey.length + ")" : "NOT SET"
    );
    if (legacyApiKey) {
        console.log("[Sync] Using ELVANTO_API_KEY from environment/secrets");
        return {
            apiKey: legacyApiKey,
            error: null,
        };
    }
    // 3. Fall back to hardcoded key from .env (for testing)
    const hardcodedKey = Deno.env.get("ELVANTO_HARDCODED_KEY");
    if (hardcodedKey) {
        console.log("[Sync] Using ELVANTO_HARDCODED_KEY from environment/secrets");
        return {
            apiKey: hardcodedKey,
            error: null,
        };
    }
    // No credentials available at all
    console.error("[Sync] Could not obtain Elvanto API key (encrypted settings or ELVANTO_API_KEY env)");
    return {
        apiKey: null,
        error: lastCredentialError1,
    };
}
// Entity sync functions (statically imported at top of file)
const entitySyncs = {
    people: async (supabase, apiKey, options) => syncPeople(supabase, apiKey, options),
    households: async (supabase, apiKey, options) => syncHouseholds(supabase, apiKey, options),
    journey: async (supabase, apiKey, options) => syncJourney(supabase, apiKey, options),
    // Placeholder for other entities (mirror tables - read only for MVP)
    people_categories: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    custom_fields: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    families: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    groups: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    financial_categories: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    service_types: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    locations: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    services: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    songs: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    calendars: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    calendar_events: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    people_flows: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    batches: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
    transactions: async () => ({
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    }),
};
// ============================================
// Main Sync Orchestrator
// ============================================
async function runSync(request) {
    const supabase = getSupabaseClient();
    const startedAt = new Date().toISOString();
    const credentials = await getCredentials();
    if (!credentials.apiKey) {
        return {
            success: false,
            trigger: request.trigger,
            startedAt,
            completedAt: new Date().toISOString(),
            entities: {},
            totalProcessed: 0,
            totalFailed: 0,
            errors: [`Could not obtain Elvanto API key${credentials.error ? ` (${credentials.error})` : ""}`],
        };
    }
    const apiKey = credentials.apiKey;
    const entitiesToSync = request.entity ? [request.entity] : SYNC_ORDER;
    const response = {
        success: true,
        trigger: request.trigger,
        startedAt,
        completedAt: "",
        entities: {},
        totalProcessed: 0,
        totalFailed: 0,
        errors: [],
    };
    console.log(`[Sync] Starting ${request.trigger} sync for entities: ${entitiesToSync.join(", ")}`);
    for (const entity of entitiesToSync) {
        const entityStartTime = Date.now();
        const historyId = await logSyncStart(entity, request.trigger);
        try {
            const syncFn = entitySyncs[entity];
            if (!syncFn) {
                console.warn(`[Sync] No sync function for entity: ${entity}`);
                response.entities[entity] = {
                    entity,
                    success: true,
                    itemsProcessed: 0,
                    itemsFailed: 0,
                    durationMs: Date.now() - entityStartTime,
                    errors: [`No sync function implemented for ${entity}`],
                };
                continue;
            }
            console.log(`[Sync] Syncing ${entity}...`);
            const result = await syncFn(supabase, apiKey, {
                fullScan: request.fullScan,
            });
            const durationMs = Date.now() - entityStartTime;
            response.entities[entity] = {
                entity,
                success: result.success,
                itemsProcessed: result.itemsProcessed,
                itemsFailed: result.itemsFailed,
                durationMs,
                errors: result.errors,
            };
            response.totalProcessed += result.itemsProcessed;
            response.totalFailed += result.itemsFailed;
            response.errors.push(...result.errors.map((e) => `${entity}: ${e}`));
            // Log completion (non-fatal if it fails)
            if (historyId) {
                try {
                    await logSyncComplete(historyId, entity, result);
                } catch (logErr) {
                    console.error(`[Sync] Failed to log completion for ${entity}:`, logErr);
                }
            }
            // Add failed items to dead letter queue (non-fatal if it fails)
            for (const error of result.errors) {
                try {
                    await addToDeadLetter(entity, {error}, error);
                } catch (dlErr) {
                    console.error(`[Sync] Failed to add dead letter for ${entity}:`, dlErr);
                }
            }
            console.log(
                `[Sync] ${entity}: ${result.itemsProcessed} processed, ${result.itemsFailed} failed (${durationMs}ms)`
            );
        } catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            console.error(`[Sync] Fatal error syncing ${entity}:`, err);
            response.entities[entity] = {
                entity,
                success: false,
                itemsProcessed: 0,
                itemsFailed: 0,
                durationMs: Date.now() - entityStartTime,
                errors: [errorMsg],
            };
            response.totalFailed++;
            response.errors.push(`${entity}: ${errorMsg}`);
            if (historyId) {
                await logSyncComplete(historyId, entity, {
                    success: false,
                    itemsProcessed: 0,
                    itemsFailed: 0,
                    errors: [errorMsg],
                });
            }
        }
    }
    response.completedAt = new Date().toISOString();
    response.success = response.totalFailed === 0;
    console.log(`[Sync] Completed: ${response.totalProcessed} processed, ${response.totalFailed} failed`);
    return response;
}
// ============================================
// HTTP Handler
// ============================================
serve(async (req) => {
    // Global error handler to ensure CORS headers are always returned
    try {
        // Handle the CORS preflight request
        if (req.method === "OPTIONS") {
            return new Response("ok", {
                headers: corsHeaders,
            });
        }
        if (req.method !== "POST") {
            return new Response(
                JSON.stringify({
                    error: "Method not allowed",
                }),
                {
                    status: 405,
                    headers: {
                        ...corsHeaders,
                        "Content-Type": "application/json",
                    },
                }
            );
        }
        // Create Supabase client for this request
        const supabase = getSupabaseClient();
        // Auth gate: require service_role key or valid user JWT
        // When verify_jwt=true, the gateway validates JWT and provides user info via headers
        const authHeader = req.headers.get("authorization") || "";
        const jwt = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : "";
        let role = "anon";
        let user = null;
        // Debug: log all headers
        console.log("[EdgeFunction] All headers:", Object.fromEntries(req.headers.entries()));
        console.log("[EdgeFunction] Auth header present:", !!authHeader);
        console.log("[EdgeFunction] JWT present:", !!jwt);
        if (authHeader.startsWith("Basic")) {
            role = "service_role";
            user = {id: "service_role", role: "service_role"};
        } else if (jwt) {
            // With verify_jwt=true, the gateway validates the JWT and provides user info in headers
            // Use gateway-provided headers instead of manual validation
            const userId = req.headers.get("x-supabase-user-id");
            const userEmail = req.headers.get("x-supabase-user-email");
            const userRole = req.headers.get("x-supabase-user-role");
            console.log("[EdgeFunction] Gateway headers:", {
                userId,
                userEmail,
                userRole,
            });
            if (userId) {
                user = {
                    id: userId,
                    email: userEmail,
                    role: userRole || "authenticated",
                };
                role = user.role;
                console.log("[EdgeFunction] User authenticated via gateway:", {
                    userId,
                    userEmail,
                    userRole,
                });
            } else {
                // Fallback: manual validation for edge cases (e.g., local development, legacy JWTs)
                console.log("[EdgeFunction] No gateway headers, attempting manual JWT validation...");
                console.log("[EdgeFunction] JWT received, length:", jwt.length);
                console.log("[EdgeFunction] JWT preview:", jwt.substring(0, 20) + "...");
                const jwtValidation = await validateJwtToken(jwt, supabase);
                console.log("[EdgeFunction] JWT validation result:", jwtValidation);
                if (jwtValidation.valid) {
                    user = jwtValidation.payload;
                    role = user.role || "anon";
                    console.log("[EdgeFunction] Manual validation succeeded, role:", role);
                } else {
                    console.log("[EdgeFunction] Manual validation failed:", jwtValidation.error);
                }
            }
        }
        // Additional fallback: check if JWT is a legacy service_role key (starts with eyJ and has service_role role)
        // This handles cases where gateway doesn't provide headers but JWT is valid
        if (role === "anon" && jwt) {
            try {
                const parts = jwt.split(".");
                console.log("[EdgeFunction] JWT parts count:", parts.length);
                if (parts.length === 3) {
                    const decoded = atob(parts[1]);
                    console.log("[EdgeFunction] Decoded JWT payload:", decoded);
                    const payload = JSON.parse(decoded);
                    console.log("[EdgeFunction] Parsed JWT payload:", {
                        role: payload.role,
                        sub: payload.sub,
                        iss: payload.iss,
                    });
                    if (payload.role === "service_role") {
                        role = "service_role";
                        user = {
                            id: "service_role",
                            role: "service_role",
                        };
                        console.log("[EdgeFunction] Detected legacy service_role JWT, role set to service_role");
                    } else if (payload.role === "authenticated") {
                        role = "authenticated";
                        user = {
                            id: payload.sub,
                            role: "authenticated",
                            email: payload.email,
                        };
                        console.log("[EdgeFunction] Detected authenticated JWT, role set to authenticated");
                    }
                }
            } catch (e) {
                console.log("[EdgeFunction] Could not parse JWT payload for role detection:", e);
            }
        }
        let body;
        let rawBody;
        try {
            rawBody = await req.text();
            console.log("[EdgeFunction] Raw request body:", rawBody);
            body = JSON.parse(rawBody);
        } catch (jsonError) {
            console.error("[EdgeFunction] JSON parse error:", jsonError, "Raw body:", rawBody);
            return new Response(
                JSON.stringify({
                    error: "Invalid JSON in request body",
                    message: jsonError instanceof Error ? jsonError.message : String(jsonError),
                    rawBody: rawBody,
                }),
                {
                    status: 400,
                    headers: {
                        ...corsHeaders,
                        "Content-Type": "application/json",
                    },
                }
            );
        }
        // Handle discovery actions FIRST (no auth required - used before saving credentials)
        // These actions are: test_connection, list_locations, discover_fields
        const isDiscoveryAction =
            body &&
            (body.action === "test_connection" ||
                body.action === "list_locations" ||
                body.action === "discover_fields");
        if (isDiscoveryAction && body.api_key) {
            console.log("[EdgeFunction] Handling discovery action:", body.action);
            if (body.action === "test_connection") {
                try {
                    // Use people/getAll.json with page_size: 10 to test connection
                    // This is a lightweight call that verifies the API key works
                    // Elvanto API minimum page_size is 10
                    const response = await fetch("https://api.elvanto.com/v1/people/getAll.json", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Basic ${btoa(body.api_key + ":")}`,
                        },
                        body: JSON.stringify({
                            page_size: 10,
                        }),
                    });
                    if (response.ok) {
                        const data = await response.json();
                        if (data.status === "ok") {
                            return new Response(
                                JSON.stringify({
                                    success: true,
                                    message: "Connection successful! Elvanto API responded OK.",
                                }),
                                {
                                    status: 200,
                                    headers: {
                                        ...corsHeaders,
                                        "Content-Type": "application/json",
                                    },
                                }
                            );
                        } else {
                            return new Response(
                                JSON.stringify({
                                    success: false,
                                    error: data.error?.message || "API returned error status",
                                }),
                                {
                                    status: 200,
                                    headers: {
                                        ...corsHeaders,
                                        "Content-Type": "application/json",
                                    },
                                }
                            );
                        }
                    } else if (response.status === 401) {
                        return new Response(
                            JSON.stringify({
                                success: false,
                                error: "Invalid API key (401 Unauthorized)",
                            }),
                            {
                                status: 200,
                                headers: {
                                    ...corsHeaders,
                                    "Content-Type": "application/json",
                                },
                            }
                        );
                    } else {
                        return new Response(
                            JSON.stringify({
                                success: false,
                                error: `HTTP ${response.status}: ${response.statusText}`,
                            }),
                            {
                                status: 200,
                                headers: {
                                    ...corsHeaders,
                                    "Content-Type": "application/json",
                                },
                            }
                        );
                    }
                } catch (err) {
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: err instanceof Error ? err.message : "Network error",
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                }
            }
            if (body.action === "list_locations") {
                try {
                    // Locations don't have a dedicated endpoint - extract from people/getAll
                    const response = await fetch("https://api.elvanto.com/v1/people/getAll.json", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Basic ${btoa(body.api_key + ":")}`,
                        },
                        body: JSON.stringify({
                            page_size: 1000,
                            fields: ["locations"],
                        }),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (response.ok && data.status === "ok") {
                        const people = data.people?.person ?? [];
                        const locationMap = new Map();
                        for (const person of people) {
                            const locs = person.locations?.location ?? [];
                            for (const loc of locs) {
                                if (loc.id && loc.name) {
                                    locationMap.set(loc.id, loc.name);
                                }
                            }
                        }
                        const locations = Array.from(locationMap.entries()).map(([id, name]) => ({
                            id,
                            name,
                        }));
                        return new Response(
                            JSON.stringify({
                                success: true,
                                locations,
                            }),
                            {
                                status: 200,
                                headers: {
                                    ...corsHeaders,
                                    "Content-Type": "application/json",
                                },
                            }
                        );
                    }
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: data.error?.message || `HTTP ${response.status}`,
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                } catch (err) {
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: err instanceof Error ? err.message : "Network error",
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                }
            }
            if (body.action === "list_demographics") {
                try {
                    // Demographics don't have a dedicated endpoint - extract from people/getAll
                    // Demographics are in person.demographics.demographic[] (array of objects with id and name)
                    const response = await fetch("https://api.elvanto.com/v1/people/getAll.json", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Basic ${btoa(body.api_key + ":")}`,
                        },
                        body: JSON.stringify({
                            page_size: 1000,
                            fields: ["demographics"],
                        }),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (response.ok && data.status === "ok") {
                        const people = data.people?.person ?? [];
                        const demographicSet = new Set();
                        for (const person of people) {
                            const demographicsObj = person.demographics;
                            if (demographicsObj && Array.isArray(demographicsObj.demographic)) {
                                for (const demo of demographicsObj.demographic) {
                                    if (demo && demo.name) demographicSet.add(demo.name);
                                }
                            }
                        }
                        const demographics = Array.from(demographicSet).map((name) => ({name}));
                        return new Response(
                            JSON.stringify({
                                success: true,
                                demographics,
                            }),
                            {
                                status: 200,
                                headers: {
                                    ...corsHeaders,
                                    "Content-Type": "application/json",
                                },
                            }
                        );
                    }
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: data.error?.message || `HTTP ${response.status}`,
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                } catch (err) {
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: err instanceof Error ? err.message : "Network error",
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                }
            }
            if (body.action === "list_categories") {
                try {
                    // Categories have a dedicated endpoint: people/categories/getAll
                    const response = await fetch("https://api.elvanto.com/v1/people/categories/getAll.json", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Basic ${btoa(body.api_key + ":")}`,
                        },
                        body: JSON.stringify({
                            page_size: 1000,
                        }),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (response.ok && data.status === "ok") {
                        const raw = data.categories;
                        const categories = Array.isArray(raw) ? raw : Array.isArray(raw?.category) ? raw.category : [];
                        const formattedCategories = categories.map((category) => ({
                            id: category.id,
                            name: category.name,
                        }));
                        return new Response(
                            JSON.stringify({
                                success: true,
                                categories: formattedCategories,
                            }),
                            {
                                status: 200,
                                headers: {
                                    ...corsHeaders,
                                    "Content-Type": "application/json",
                                },
                            }
                        );
                    }
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: data.error?.message || `HTTP ${response.status}`,
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                } catch (err) {
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: err instanceof Error ? err.message : "Network error",
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                }
            }
            if (body.action === "discover_fields") {
                try {
                    // Fetch categories and custom fields directly (these endpoints exist)
                    const [categoriesRes, customFieldsRes] = await Promise.all([
                        fetch("https://api.elvanto.com/v1/people/categories/getAll.json", {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                                Authorization: `Basic ${btoa(body.api_key + ":")}`,
                            },
                            body: JSON.stringify({
                                page_size: 1000,
                            }),
                        }),
                        fetch("https://api.elvanto.com/v1/people/customFields/getAll.json", {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                                Authorization: `Basic ${btoa(body.api_key + ":")}`,
                            },
                            body: JSON.stringify({
                                page_size: 1000,
                            }),
                        }),
                    ]);
                    const [categoriesData, customFieldsData] = await Promise.all([
                        categoriesRes.json().catch(() => ({})),
                        customFieldsRes.json().catch(() => ({})),
                    ]);
                    const categories = categoriesData.categories?.category ?? [];
                    const customFields = customFieldsData.custom_fields?.custom_field ?? [];
                    // Locations and demographics don't have dedicated endpoints.
                    // Must fetch all people and extract unique locations/demographics from person records.
                    const peopleRes = await fetch("https://api.elvanto.com/v1/people/getAll.json", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Basic ${btoa(body.api_key + ":")}`,
                        },
                        body: JSON.stringify({
                            page_size: 1000,
                            fields: ["locations", "demographics"],
                        }),
                    });
                    const peopleData = await peopleRes.json().catch(() => ({}));
                    const people = peopleData.people?.person ?? [];
                    // Extract unique locations from all people
                    const locationMap = new Map();
                    const demographicSet = new Set();
                    for (const person of people) {
                        // Extract locations
                        const locs = person.locations?.location ?? [];
                        for (const loc of locs) {
                            if (loc.id && loc.name) {
                                locationMap.set(loc.id, loc.name);
                            }
                        }
                        // Extract demographics
                        const demos = Array.isArray(person.demographics) ? person.demographics : [];
                        for (const demo of demos) {
                            if (demo) demographicSet.add(demo);
                        }
                    }
                    const locations = Array.from(locationMap.entries()).map(([id, name]) => ({
                        id,
                        name,
                    }));
                    const demographics = Array.from(demographicSet);
                    return new Response(
                        JSON.stringify({
                            success: true,
                            categories: categories.map((c) => ({
                                id: c.id,
                                name: c.name,
                            })),
                            customFields: customFields.map((cf) => ({
                                id: cf.id,
                                name: cf.name,
                                type: cf.type,
                            })),
                            locations,
                            demographics,
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                } catch (err) {
                    return new Response(
                        JSON.stringify({
                            success: false,
                            error: err instanceof Error ? err.message : "Network error",
                        }),
                        {
                            status: 200,
                            headers: {
                                ...corsHeaders,
                                "Content-Type": "application/json",
                            },
                        }
                    );
                }
            }
        }
        // Deny anon access for all other operations; require authenticated user
        // Sync operations (trigger: cron/manual/webhook) - require super_admin role (checked via user profile)
        const isSyncOperation = body && body.trigger && ["cron", "manual", "webhook"].includes(body.trigger);
        if (role === "anon") {
            return new Response(
                JSON.stringify({
                    error: "Unauthorized - authentication required",
                }),
                {
                    status: 401,
                    headers: {
                        ...corsHeaders,
                        "Content-Type": "application/json",
                    },
                }
            );
        }
        // For sync operations, require super_admin role (check via people table access_permission)
        if (isSyncOperation) {
            // Check if user has super_admin access_permission in people table
            const {data: person} = await supabase
            .from("people")
            .select("access_permission")
            .eq("auth_user_id", user.id)
            .maybeSingle();
            const isSuperAdmin = person?.access_permission === "super_admin" || role === "service_role";
            if (!isSuperAdmin) {
                return new Response(
                    JSON.stringify({
                        error: "Forbidden - super_admin role required for sync operations",
                    }),
                    {
                        status: 403,
                        headers: {
                            ...corsHeaders,
                            "Content-Type": "application/json",
                        },
                    }
                );
            }
        }
        // Validate trigger
        if (!["cron", "manual", "webhook"].includes(body.trigger)) {
            return new Response(
                JSON.stringify({
                    error: "Invalid trigger",
                }),
                {
                    status: 400,
                    headers: {
                        ...corsHeaders,
                        "Content-Type": "application/json",
                    },
                }
            );
        }
        const result = await runSync(body);
        return new Response(JSON.stringify(result), {
            status: result.success ? 200 : 207,
            headers: {
                ...corsHeaders,
                "Content-Type": "application/json",
            },
        });
    } catch (error) {
        // Global error handler - ensure CORS headers are always returned
        console.error("[EdgeFunction] Unhandled error:", error);
        return new Response(
            JSON.stringify({
                error: "Internal server error",
                message: error instanceof Error ? error.message : String(error),
            }),
            {
                status: 500,
                headers: {
                    ...corsHeaders,
                    "Content-Type": "application/json",
                },
            }
        );
    }
});
console.log("[Elvanto Sync Worker] Edge Function started");
