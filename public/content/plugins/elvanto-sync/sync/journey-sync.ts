/**
 * Journey Sync Logic — Sync journey grid from Elvanto categories + locations
 * Sunday Services track (category-derived) + Campus tracks (location-derived)
 *
 * Uses shared modules from ../shared for common sync logic
 */

import type {TypedSupabaseClient} from "@/core/plugins/PluginAPI";
import {
    getDateFilterForEntity,
    loadStageMap,
    createElvantoClient,
    type ElvantoPerson,
    type SyncResult,
    type TrackIds,
    type ElvantoCategory,
    type LocationTrackPairing,
} from "../shared";
import {saveWatermark} from "../shared/watermark";

// ============================================
// Main Journey Sync Function
// ============================================

export async function syncJourney(
    supabase: TypedSupabaseClient,
    apiKey: string,
    options: {
        fullScan?: boolean;
        onProgress?: (processed: number, total: number) => void;
    } = {}
): Promise<SyncResult> {
    const result: SyncResult = {
        success: true,
        itemsProcessed: 0,
        itemsFailed: 0,
        errors: [],
        lastDateModified: null,
    };

    try {
        // Create shared Elvanto client
        const client = createElvantoClient({apiKey, isBrowser: true});

        // Load location pairings
        const locationPairings = await loadLocationPairings(supabase);

        // Load category name lookup
        const categories = await client.getCategories();
        const categoryNameMap = new Map(categories.map((c) => [c.id, c.name]));

        // Load journey transform groups (conditional format)
        const journeyTransformGroups = await loadJourneyTransformGroups(supabase);

        // Determine date filter
        let dateFilter: string | null = null;
        if (!options.fullScan) {
            dateFilter = await getDateFilterForEntity(supabase, "people", "date_modified");
        }

        console.log(`[JourneySync] Starting sync${dateFilter ? ` (since ${dateFilter})` : " (full scan)"}`);

        // Get journey track IDs from Supabase
        const trackIds = await getJourneyTrackIds(supabase);
        if (!trackIds.sundayServices) {
            result.errors.push("Sunday Services journey track not found. Run migration first.");
            result.success = false;
            return result;
        }

        let page = 1;
        const pageSize = 1000;
        let hasMore = true;
        let lastDateModified: string | null = null;

        while (hasMore) {
            const response = await client.getPeople(page, pageSize, dateFilter || undefined, [
                "category_id",
                "locations",
                "archived",
                "deceased",
                "contact",
                "suspended",
                "volunteer",
            ]);
            const people = response.people.person;

            if (!people.length) {
                hasMore = false;
                break;
            }

            for (const person of people) {
                try {
                    // Compute journey updates from transform groups (conditional format)
                    const journeyUpdates = computeJourneyUpdatesFromGroups(
                        person,
                        categoryNameMap,
                        trackIds,
                        locationPairings,
                        journeyTransformGroups
                    );

                    if (Object.keys(journeyUpdates).length === 0) {
                        // No journey tracks to update for this person
                        continue;
                    }

                    // Resolve stage slugs to stage UUIDs (migration 20260908200000 moved
                    // journey_stages PK slug→uuid; stages created through JourneySettingsManager
                    // carry random UUIDs, so hardcoded deterministic UUIDs are no longer valid).
                    // Values that are already UUIDs are kept as-is.
                    const stageMap = await loadStageMap(supabase);
                    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
                    for (const [trackId, stageValue] of Object.entries(journeyUpdates)) {
                        if (stageValue && typeof stageValue === "string") {
                            if (uuidRegex.test(stageValue)) {
                                // Already a stage UUID — keep as-is
                                continue;
                            }
                            if (stageMap.has(stageValue)) {
                                journeyUpdates[trackId] = stageMap.get(stageValue)!;
                            } else {
                                // Unknown slug — skip rather than write an orphan UUID
                                delete journeyUpdates[trackId];
                            }
                        }
                    }
                    if (Object.keys(journeyUpdates).length === 0) {
                        continue;
                    }

                    // Update person's journey JSONB
                    const {error} = await supabase
                    .from("people")
                    .update({
                        journey: journeyUpdates,
                        _synced_at: new Date().toISOString(),
                        _source_modified: person.date_modified,
                    })
                    .eq("elvanto_id", person.id);

                    if (error) {
                        result.errors.push(`Person ${person.id}: ${error.message}`);
                        result.itemsFailed++;
                    } else {
                        result.itemsProcessed++;

                        if (!lastDateModified || person.date_modified > lastDateModified) {
                            lastDateModified = person.date_modified;
                        }
                    }
                } catch (err) {
                    result.errors.push(`Person ${person.id}: ${err instanceof Error ? err.message : String(err)}`);
                    result.itemsFailed++;
                }
            }

            if (options.onProgress) {
                options.onProgress(result.itemsProcessed, response.people.total);
            }

            hasMore = people.length === pageSize;
            page++;

            if (hasMore) await new Promise((resolve) => setTimeout(resolve, 100));
        }

        // Update watermark (using people entity watermark since journey sync is part of people sync)
        if (lastDateModified) {
            await saveWatermark(supabase, "people", lastDateModified, result.itemsProcessed);
            result.lastDateModified = lastDateModified;
        }

        console.log(`[JourneySync] Completed: ${result.itemsProcessed} processed, ${result.itemsFailed} failed`);
    } catch (err) {
        result.success = false;
        result.errors.push(`Sync failed: ${err instanceof Error ? err.message : String(err)}`);
        console.error("[JourneySync] Fatal error:", err);
    }

    return result;
}

// ============================================
// Journey Computation Logic
// ============================================

async function getJourneyTrackIds(supabase: TypedSupabaseClient): Promise<TrackIds> {
    const {data: tracks} = await supabase.from("journey_tracks").select("id, name, elvanto_location_id");

    const trackIds: TrackIds = {
        sundayServices: "",
        campusTracks: new Map(),
    };

    for (const track of tracks ?? []) {
        if (track.name === "Sunday Services" && !track.elvanto_location_id) {
            trackIds.sundayServices = track.id;
        } else if (track.elvanto_location_id) {
            trackIds.campusTracks.set(track.elvanto_location_id, track.id);
        }
    }

    return trackIds;
}

function computeJourneyUpdates(
    person: ElvantoPerson,
    categoryNameMap: Map<string, string>,
    trackIds: TrackIds,
    locationPairings: LocationTrackPairing[]
): Record<string, string> {
    const updates: Record<string, string> = {};

    // 1. Sunday Services track (from People Category)
    if (trackIds.sundayServices) {
        const categoryName = categoryNameMap.get(person.category_id) ?? "";
        const stage = computeSundayStage(person, categoryName);
        if (stage) {
            updates[trackIds.sundayServices] = stage;
        }
    }

    // 2. Campus tracks (from Elvanto locations)
    const locations = person.locations?.location;
    if (locations && Array.isArray(locations)) {
        for (const loc of locations) {
            if (!loc?.id) continue;

            // Find pairing for this location
            const pairing = locationPairings.find((p) => p.elvanto_location_id === loc.id);
            if (pairing?.journey_track_id) {
                const stage = computeLocationStage(person);
                updates[pairing.journey_track_id] = stage;
            } else if (trackIds.campusTracks.has(loc.id)) {
                // Fallback to trackIds map if no explicit pairing
                const stage = computeLocationStage(person);
                updates[trackIds.campusTracks.get(loc.id)!] = stage;
            }
        }
    }

    return updates;
}

function computeSundayStage(person: ElvantoPerson, categoryName: string): string | null {
    // Status overrides (priority order)
    if (person.contact === 1 || person.suspended === 1) {
        return "archived";
    }
    if (person.archived === 1 || person.deceased === 1) {
        return "deleted_privacy_data";
    }

    // Category mapping
    const normalized = categoryName
    .trim()
    .replace(/[*_]+$/, "")
    .toLowerCase();

    const mapping: Record<string, string> = {
        "sunday guest": "guest",
        "sunday linked": "linked",
        "sunday regular": "regular",
        "community connection": "contact",
    };

    return mapping[normalized] ?? "contact";
}

function computeLocationStage(person: ElvantoPerson): string {
    // Same status overrides as Sunday Services
    if (person.contact === 1 || person.suspended === 1) {
        return "archived";
    }
    if (person.archived === 1 || person.deceased === 1) {
        return "deleted_privacy_data";
    }
    return "contact"; // Conservative default
}

/**
 * Compute journey updates from transform groups (conditional format).
 * Returns journey track_id → stage_id updates.
 */
function computeJourneyUpdatesFromGroups(
    person: ElvantoPerson,
    categoryNameMap: Map<string, string>,
    trackIds: TrackIds,
    locationPairings: LocationTrackPairing[],
    transformGroups: any[]
): Record<string, string> {
    const updates: Record<string, string> = {};

    // Enrich person with category name for condition matching
    const enrichedRecord: Record<string, any> = {...person};
    if (categoryNameMap && person.category_id) {
        enrichedRecord.category_name = categoryNameMap.get(person.category_id) || null;
    }

    for (const group of transformGroups) {
        if (!evaluateJourneyGroupConditions(group, enrichedRecord)) continue;

        for (const transform of group.transforms ?? []) {
            if (transform.trackId && transform.stageId) {
                updates[transform.trackId] = transform.stageId;
            }
        }
    }

    return updates;
}

function evaluateJourneyGroupConditions(group: any, record: Record<string, any>): boolean {
    if (!group.conditions || group.conditions.length === 0) return true;

    let result = evaluateJourneyCondition(group.conditions[0], record);

    for (let i = 1; i < group.conditions.length; i++) {
        const conditionResult = evaluateJourneyCondition(group.conditions[i], record);
        const logic = group.conditions[i].logic || "AND";

        if (logic === "AND") {
            result = result && conditionResult;
        } else if (logic === "OR") {
            result = result || conditionResult;
        } else if (logic === "XOR") {
            result = (result || conditionResult) && !(result && conditionResult);
        }
    }

    return result;
}

function evaluateJourneyCondition(condition: any, record: Record<string, any>): boolean {
    let fieldValues: any[] = [];

    if (condition.field === "category") {
        fieldValues = [record.category_id];
        if (record.category_name) fieldValues.push(record.category_name);
    } else if (condition.field === "demographic") {
        const demographics = record.demographics?.demographic;
        if (Array.isArray(demographics)) {
            for (const d of demographics) {
                if (d?.id) fieldValues.push(d.id);
                if (d?.name) fieldValues.push(d.name);
            }
        }
    } else if (condition.field === "location") {
        const locations = record.locations?.location;
        if (Array.isArray(locations)) {
            for (const l of locations) {
                if (l?.id) fieldValues.push(l.id);
                if (l?.name) fieldValues.push(l.name);
            }
        }
    } else if (condition.field === "status_contact") {
        fieldValues = [record.contact === 1 ? "1" : "0"];
    } else if (condition.field === "status_archived") {
        fieldValues = [(record.archived === 1 || record.deceased === 1) ? "1" : "0"];
    }

    fieldValues = fieldValues.filter((v) => v !== null && v !== undefined);
    if (fieldValues.length === 0) return false;

    const checkValue = (val: any): boolean => {
        const conditionValue = String(condition.value);
        const valStr = String(val);
        if (condition.operator === "equals") {
            return valStr.toLowerCase() === conditionValue.toLowerCase();
        } else if (condition.operator === "not_equals") {
            return valStr.toLowerCase() !== conditionValue.toLowerCase();
        } else if (condition.operator === "contains") {
            return valStr.toLowerCase().includes(conditionValue.toLowerCase());
        }
        return false;
    };

    return fieldValues.some(checkValue);
}

// ============================================
// Helper Functions
// ============================================

async function loadJourneyTransformGroups(supabase: TypedSupabaseClient): Promise<any[]> {
    const {data} = await (supabase as any)
    .from("elvanto_sync_config")
    .select("value")
    .eq("key", "elvanto-sync_journey_transform_groups")
    .maybeSingle();

    return (data?.value as any[]) ?? [];
}

async function loadLocationPairings(supabase: TypedSupabaseClient): Promise<LocationTrackPairing[]> {
    const {data} = await (supabase as any)
    .from("elvanto_sync_config")
    .select("value")
    .eq("key", "elvanto-sync_location_track_pairings")
    .maybeSingle();

    return (data?.value as LocationTrackPairing[]) ?? [];
}
