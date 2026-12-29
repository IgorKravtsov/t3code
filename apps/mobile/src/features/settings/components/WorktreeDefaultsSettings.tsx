import { useRef } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { SettingsSection } from "./SettingsSection";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";

export function WorktreeDefaultsSettings(props: {
  baseBranch: string | null;
  disabled: boolean;
  onChange: (patch: ServerSettingsPatch) => void;
}) {
  const gt = useGT();
  return (
    <SettingsSection>
      <WorktreeTextSetting
        label={gt`Default worktree base branch`}
        description={gt`Base ref for threads that start in a new worktree, such as origin/GA. Leave empty to use the repository's default branch. An explicitly selected branch takes priority.`}
        value={props.baseBranch}
        disabled={props.disabled}
        onChange={(value) => props.onChange({ defaultWorktreeBaseBranch: value })}
      />
    </SettingsSection>
  );
}

function WorktreeTextSetting(props: {
  label: string;
  description: string;
  value: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const edited = useRef(false);
  return (
    <View className="gap-2 px-4 py-3">
      <Text className="text-base text-foreground">{props.label}</Text>
      <Text className="text-sm text-foreground-muted">{props.description}</Text>
      <AppTextInput
        key={props.value}
        accessibilityLabel={props.label}
        defaultValue={props.value ?? ""}
        placeholder={
          props.value === null
            ? gt({ context: "values differ across targets" })`Mixed`
            : gt`Repository default`
        }
        editable={!props.disabled}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-10 rounded-xl px-3 py-2 text-base text-foreground"
        onChangeText={() => {
          edited.current = true;
        }}
        onEndEditing={(event) => {
          const value = event.nativeEvent.text.trim();
          if (!props.disabled && edited.current && value !== props.value) props.onChange(value);
          edited.current = false;
        }}
      />
    </View>
  );
}
