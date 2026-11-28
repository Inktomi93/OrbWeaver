// domain/buddy/contract/errors — the reason codes the buddy verbs throw with `DomainOperationError`.

export const BUDDY_OP_CODES = {
  /** The instance switch (`EffectiveAppConfig.buddyEnabled`) is off. */
  disabled: "buddy_disabled",
} as const;
