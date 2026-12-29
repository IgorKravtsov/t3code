import { useState } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@t3tools/contracts/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ConnectionFormField } from "../connection/ConnectionFormField";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "./components/SettingsSection";

export function EnvironmentNameSetting(props: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig | null;
  readonly allowed: boolean;
}) {
  const gt = useGT();
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = props.config?.environment.capabilities.environmentName === true;
  const disabled = !props.allowed || !supported || saving;
  const name = draft ?? props.config?.settings.environmentName ?? "";
  const renameFailed = gt`Could not rename environment.`;
  async function save(value: string) {
    if (disabled) return;
    setSaving(true);
    setError(null);
    try {
      const result = await update({
        environmentId: props.environmentId,
        input: { patch: { environmentName: value.trim() } },
      });
      if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : renameFailed);
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsSection title={gt`Environment name`}>
      <View className="gap-3 p-4">
        <ConnectionFormField
          label={gt({ context: "noun, environment name field" })`Name`}
          value={name}
          placeholder={props.config?.environment.label ?? gt`My laptop`}
          maxLength={ENVIRONMENT_NAME_MAX_LENGTH}
          editable={!disabled}
          onChangeText={setDraft}
        />
        <Text className="text-sm text-foreground-muted">
          {!supported
            ? gt`Connect to an updated server to rename this environment.`
            : !props.allowed
              ? gt`Your session cannot change this environment's settings.`
              : gt`Shared by all clients connected to this machine. Leave empty to use its detected name.`}
        </Text>
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </View>
      <SettingsActionRow
        icon="checkmark"
        label={gt`Save name`}
        disabled={disabled}
        loading={saving}
        onPress={() => {
          void save(name);
        }}
      />
      <SettingsActionRow
        icon="arrow.clockwise"
        label={gt`Use detected name`}
        disabled={disabled || !props.config?.settings.environmentName}
        onPress={() => {
          void save("");
        }}
      />
    </SettingsSection>
  );
}
