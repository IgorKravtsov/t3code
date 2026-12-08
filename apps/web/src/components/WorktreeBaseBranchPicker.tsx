import { trimAsciiWhitespace, type EnvironmentId } from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages, Var, plural, part } from "gt-react";
import { ChevronDownIcon, GitBranchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { usePaginatedBranches } from "../state/queries";
import { useEnvironmentQuery, useEnvironmentQuerySelector } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import { BranchPicker, BranchPickerRefItem } from "./BranchPicker";
import {
  resolveBranchTriggerLabel,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
} from "./BranchToolbar.logic";
import { MiddleTruncate } from "./ui/middle-truncate";
import { Button } from "./ui/button";
import { ComboboxItem, ComboboxTrigger } from "./ui/combobox";

const hasStatusSnapshot = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  result._tag !== "Initial";

const CUSTOM_REF_ITEM_PREFIX = "__custom_ref__:";

/**
 * Without the start-from-origin switch the picker is for a stored default: it lists
 * origin/<name> refs beside local ones and accepts a typed ref that is not listed.
 */
export function WorktreeBaseBranchPicker({
  environmentId,
  cwd,
  value,
  onValueChange,
  startFromOrigin,
  onStartFromOriginChange,
  placeholder,
  disabled = false,
  id,
  "aria-label": ariaLabel,
}: {
  environmentId: EnvironmentId;
  cwd: string | null;
  value: string;
  onValueChange: (branch: string) => void;
  startFromOrigin?: boolean;
  onStartFromOriginChange?: (checked: boolean) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trimmedQuery = trimAsciiWhitespace(query);
  const originControl =
    startFromOrigin !== undefined && onStartFromOriginChange
      ? { checked: startFromOrigin, onCheckedChange: onStartFromOriginChange }
      : undefined;
  const freeform = originControl === undefined;
  if (disabled && open) {
    setOpen(false);
    setQuery("");
  }
  const refreshLocalStatusForPicker = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  // Status events carry the refs revision, so a fetch while the menu is open reloads its refs.
  const statusReady = useEnvironmentQuerySelector(
    open && cwd !== null ? vcsEnvironment.status({ environmentId, input: { cwd } }) : null,
    hasStatusSnapshot,
  );
  const reconcileRefs = useEffectEvent(() => {
    if (cwd !== null) void refreshLocalStatusForPicker({ environmentId, input: { cwd } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a fetch before the status stream's first snapshot becomes its baseline, so reconcile refs once that snapshot exists
  useEffect(() => {
    if (statusReady) reconcileRefs();
  }, [statusReady]);
  const branches = usePaginatedBranches(
    { environmentId, cwd: open ? cwd : null, query: sanitizeNewRefName(query) },
    { includeMatchingRemoteRefs: freeform },
    messages,
  );
  const listedSelectedRef = value
    ? branches.refs.find((branch) => branch.name === value)
    : undefined;
  const selectedRefQuery = useEnvironmentQuery(
    cwd && value && startFromOrigin && listedSelectedRef === undefined
      ? vcsEnvironment.listRefs({
          environmentId,
          input: { cwd, query: value, limit: 10 },
        })
      : null,
  );
  const selectedRef =
    listedSelectedRef ?? selectedRefQuery.data?.refs.find((branch) => branch.name === value);
  const label = freeform
    ? value || placeholder || gt`Select ref`
    : resolveBranchTriggerLabel(
        {
          activeWorktreePath: null,
          effectiveEnvMode: "worktree",
          resolvedActiveBranch: value || null,
          resolvedActiveBranchIsRemote: selectedRef ? selectedRef.isRemote === true : null,
          startFromOrigin: startFromOrigin ?? false,
        },
        messages,
      );
  const branchByName = new Map(branches.refs.map((branch) => [branch.name, branch]));
  const customRef =
    freeform && trimmedQuery && !branchByName.has(trimmedQuery) ? trimmedQuery : null;
  const customItems = customRef ? [`${CUSTOM_REF_ITEM_PREFIX}${customRef}`] : [];
  const normalizedQuery = trimmedQuery.toLowerCase();
  const branchItems = [...branchByName.keys()];
  const items = [...customItems, ...branchItems];
  const filteredItems = [
    ...customItems,
    ...branchItems.filter((itemValue) =>
      shouldIncludeBranchPickerItem({
        itemValue,
        normalizedQuery,
        createBranchItemValue: null,
        checkoutPullRequestItemValue: null,
      }),
    ),
  ];
  const hasNextPage = branches.data?.nextCursor != null;
  const shown = branches.refs.length;
  const total = branches.data?.totalCount ?? 0;
  const statusText =
    branches.error ??
    (branches.isLoadingFirstPage
      ? gt`Loading refs...`
      : branches.isFetchingNextPage
        ? gt`Loading more refs...`
        : hasNextPage
          ? gt`${plural(
              { total },
              {
                one: part`Showing ${{ shown }} of ${{ total }} refs`,
                other: part`Showing ${{ shown }} of ${{ total }} refs`,
              },
            )}`
          : null);
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const select = (item: string) => {
    onValueChange(
      item.startsWith(CUSTOM_REF_ITEM_PREFIX) ? item.slice(CUSTOM_REF_ITEM_PREFIX.length) : item,
    );
    handleOpenChange(false);
  };
  return (
    <BranchPicker
      items={items}
      filteredItems={filteredItems}
      value={value || null}
      query={query}
      onQueryChange={setQuery}
      open={open}
      onOpenChange={handleOpenChange}
      onSelectItem={select}
      hasNextPage={hasNextPage}
      isFetchingNextPage={branches.isFetchingNextPage}
      onLoadNext={branches.loadNext}
      statusText={statusText}
      isLoadingRefs={branches.isLoadingFirstPage}
      originControl={originControl}
      popupProps={{ align: "start", side: "bottom", className: "flex w-80 flex-col" }}
      getItemType={(item) => (item.startsWith(CUSTOM_REF_ITEM_PREFIX) ? "custom-ref" : "branch")}
      renderItem={(name, index) => {
        if (name.startsWith(CUSTOM_REF_ITEM_PREFIX)) {
          return (
            <ComboboxItem
              hideIndicator
              key={name}
              index={index}
              value={name}
              onClick={() => select(name)}
            >
              <span className="truncate">
                <T>
                  Use &quot;<Var>{customRef}</Var>&quot;
                </T>
              </span>
            </ComboboxItem>
          );
        }
        const branch = branchByName.get(name);
        return branch ? (
          <BranchPickerRefItem
            branch={branch}
            projectCwd={cwd}
            index={index}
            onClick={() => select(branch.name)}
          />
        ) : null;
      }}
    >
      <ComboboxTrigger
        id={id}
        aria-label={ariaLabel}
        disabled={disabled || !cwd}
        render={<Button variant="outline" size="sm" />}
        className="w-full justify-between "
      >
        <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <MiddleTruncate value={label} className="flex-1 text-left" />
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </ComboboxTrigger>
    </BranchPicker>
  );
}
