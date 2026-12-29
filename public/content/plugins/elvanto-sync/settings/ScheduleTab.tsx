import {Heading, Text, Card, Alert, Button, Input, Select} from "@/core/ui";
import {usePluginAPIContext} from "@/core/plugins/PluginAPI";
import {useState, useMemo} from "react";
import {Stack} from "styled-system/jsx";
import {createListCollection} from "@ark-ui/react";
import {ChevronsUpDownIcon, CheckIcon, XIcon, AlertCircleIcon, CheckCircleIcon} from "lucide-react";
import {triggerElvantoSync, type SyncTriggerResult} from "../sync/trigger-sync";

/**
 * Schedule Tab — Skeleton (full implementation in Phase 10)
 */
export function ScheduleTab() {
    const {settings, toast, supabase} = usePluginAPIContext();
    const [cronExpression, setCronExpression] = useState("0 2 * * *");
    const [syncDirection, setSyncDirection] = useState<"pull_only" | "bidirectional">("pull_only");
    const [loading, setLoading] = useState(false);
    const [syncResult, setSyncResult] = useState<SyncTriggerResult | null>(null);
    const [showSyncReport, setShowSyncReport] = useState(false);

    const handleSave = async () => {
        setLoading(true);
        try {
            await settings.setConfig("cron_expression", cronExpression);
            await settings.setConfig("sync_direction", syncDirection);
            toast.success("Schedule saved");
        } catch (err) {
            console.error("[ScheduleTab] Failed to save:", err);
            toast.error("Failed to save schedule");
        } finally {
            setLoading(false);
        }
    };

    const handleSyncNow = async () => {
        setLoading(true);
        setSyncResult(null);
        setShowSyncReport(false);
        try {
            const result = await triggerElvantoSync(supabase, {trigger: "manual"});
            setSyncResult(result);
            if (result.success) {
                toast.success(`Sync complete: ${result.totalProcessed} processed, ${result.totalFailed} failed`);
            } else {
                toast.error(`Sync completed with errors: ${result.totalFailed} failed`);
            }
            setShowSyncReport(true);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            console.error("[ScheduleTab] Sync trigger error:", message);
            toast.error(`Failed to trigger sync: ${message}`);
        } finally {
            setLoading(false);
        }
    };

    const syncDirectionCollection = useMemo(
        () =>
            createListCollection({
                items: [
                    {label: "Pull Only (Elvanto → Supabase)", value: "pull_only"},
                    {label: "Bidirectional (Pull + Push)", value: "bidirectional"},
                ],
            }),
        []
    );

    const syncDirectionValue = syncDirection ? [syncDirection] : [];

    return (
        <Stack>
            <Heading textStyle="md">Schedule</Heading>
            <Text color="fg.muted" textStyle="sm">
                Configure automatic synchronization schedule and trigger manual syncs.
            </Text>

            <Card.Root>
                <Card.Header>
                    <Card.Title>Automatic Sync Schedule</Card.Title>
                    <Card.Description>Cron expression for scheduled sync runs (UTC timezone)</Card.Description>
                </Card.Header>
                <Card.Body>
                    <Stack>
                        <Stack gap="2">
                            <Text textStyle="sm" fontWeight="medium">
                                Cron Expression
                            </Text>
                            <Input
                                value={cronExpression}
                                onChange={(e) => setCronExpression(e.target.value)}
                                placeholder="0 2 * * *"
                                disabled={loading}
                            />
                            <Text color="fg.muted" textStyle="sm">
                                Default: "0 2 * * *" (daily at 02:00 UTC). Uses standard cron format.
                            </Text>
                        </Stack>

                        <Stack gap="2">
                            <Text textStyle="sm" fontWeight="medium">
                                Sync Direction
                            </Text>
                            <Select.Root
                                collection={syncDirectionCollection}
                                value={syncDirectionValue}
                                onValueChange={(details) =>
                                    setSyncDirection(details.value[0] as "pull_only" | "bidirectional")
                                }
                                disabled={loading}>
                                <Select.Control>
                                    <Select.Trigger width="100%">
                                        <Select.ValueText placeholder="Select direction" />
                                        <Select.Indicator>
                                            <ChevronsUpDownIcon />
                                        </Select.Indicator>
                                    </Select.Trigger>
                                </Select.Control>
                                <Select.Positioner>
                                    <Select.Content>
                                        {syncDirectionCollection.items.map((item) => (
                                            <Select.Item key={item.value} item={item}>
                                                <Select.ItemText>{item.label}</Select.ItemText>
                                                <Select.ItemIndicator>
                                                    <CheckIcon />
                                                </Select.ItemIndicator>
                                            </Select.Item>
                                        ))}
                                    </Select.Content>
                                </Select.Positioner>
                            </Select.Root>
                            <Text color="fg.muted" textStyle="sm">
                                MVP: Pull only. Bidirectional requires explicit admin action for pushes.
                            </Text>
                        </Stack>

                        <Stack flexDirection="row">
                            <Button onClick={handleSave} loading={loading} disabled={loading}>
                                Save Schedule
                            </Button>
                            <Button variant="outline" onClick={handleSyncNow} loading={loading} disabled={loading}>
                                Sync Now
                            </Button>
                        </Stack>

                        {syncResult && showSyncReport && (
                            <Card.Root variant={syncResult.success ? "default" : "destructive"}>
                                <Card.Header flexDirection="row" justify="space-between" align="center">
                                    <Card.Title>Sync Report</Card.Title>
                                    <Button variant="ghost" size="sm" onClick={() => setShowSyncReport(false)}>
                                        <XIcon size={16} />
                                    </Button>
                                </Card.Header>
                                <Card.Body>
                                    <Stack gap="2">
                                        <Stack flexDirection="row" justify="space-between">
                                            <Text textStyle="sm">Total Processed</Text>
                                            <Text textStyle="sm" fontWeight="semibold">
                                                {syncResult.totalProcessed}
                                            </Text>
                                        </Stack>
                                        <Stack flexDirection="row" justify="space-between">
                                            <Text textStyle="sm">Total Failed</Text>
                                            <Text
                                                textStyle="sm"
                                                fontWeight="semibold"
                                                color={syncResult.totalFailed > 0 ? "fg.danger" : "fg.success"}>
                                                {syncResult.totalFailed}
                                            </Text>
                                        </Stack>
                                        {syncResult.entities && Object.keys(syncResult.entities).length > 0 && (
                                            <>
                                                <Text textStyle="sm" fontWeight="medium">
                                                    Per-Entity Results
                                                </Text>
                                                <Stack gap="1">
                                                    {Object.entries(syncResult.entities).map(
                                                        ([entity, res]: [string, any]) => (
                                                            <Stack
                                                                key={entity}
                                                                flexDirection="row"
                                                                justify="space-between"
                                                                textStyle="xs">
                                                                <Text color="fg.muted">{entity}</Text>
                                                                <Stack flexDirection="row" gap="2" align="center">
                                                                    <Text color="fg.success">
                                                                        {res.itemsProcessed ?? 0} processed
                                                                    </Text>
                                                                    {res.itemsFailed && res.itemsFailed > 0 && (
                                                                        <Text color="fg.danger">
                                                                            {res.itemsFailed} failed
                                                                        </Text>
                                                                    )}
                                                                </Stack>
                                                            </Stack>
                                                        )
                                                    )}
                                                </Stack>
                                            </>
                                        )}
                                        {syncResult.errors && syncResult.errors.length > 0 && (
                                            <>
                                                <Text textStyle="sm" fontWeight="medium">
                                                    Errors
                                                </Text>
                                                <Stack gap="1">
                                                    {syncResult.errors.slice(0, 5).map((err, i) => (
                                                        <Alert.Root key={i} variant="destructive" textStyle="xs">
                                                            <Alert.Icon>
                                                                <AlertCircleIcon size={14} />
                                                            </Alert.Icon>
                                                            <Alert.Description>{err}</Alert.Description>
                                                        </Alert.Root>
                                                    ))}
                                                    {syncResult.errors.length > 5 && (
                                                        <Text color="fg.muted" textStyle="xs">
                                                            ... and {syncResult.errors.length - 5} more
                                                        </Text>
                                                    )}
                                                </Stack>
                                            </>
                                        )}
                                    </Stack>
                                </Card.Body>
                            </Card.Root>
                        )}
                    </Stack>
                </Card.Body>
            </Card.Root>

            <Card.Root>
                <Card.Header>
                    <Card.Title>Cron Expression Reference</Card.Title>
                </Card.Header>
                <Card.Body>
                    <Stack gap="1" textStyle="sm">
                        <Text>
                            <strong>Format:</strong> minute hour day month weekday
                        </Text>
                        <Text>
                            <strong>Examples:</strong>
                        </Text>
                        <Text color="fg.muted">0 2 * * * — Daily at 02:00 UTC</Text>
                        <Text color="fg.muted">0 2 * * 0 — Weekly on Sunday at 02:00 UTC</Text>
                        <Text color="fg.muted">0 2 1 * * — Monthly on 1st at 02:00 UTC</Text>
                        <Text color="fg.muted">0 2 * * 1-5 — Weekdays at 02:00 UTC</Text>
                    </Stack>
                </Card.Body>
            </Card.Root>

            <Alert.Root variant="subtle">
                <Alert.Title>MVP: Pull Only</Alert.Title>
                <Alert.Description>
                    Write-back (Supabase → Elvanto) is disabled by default. Enable "Bidirectional" only after careful
                    review. All pushes require explicit admin action in the UI.
                </Alert.Description>
            </Alert.Root>
        </Stack>
    );
}
