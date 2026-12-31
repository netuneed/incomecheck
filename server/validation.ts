import { z } from 'zod';

export const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;

export const TELEMETRY_EVENTS = [
  'app_open',
  'entry_created',
  'entry_received',
  'client_created',
  'expense_toggled',
  'sync_completed',
  'reminder_tested'
] as const;

export const TELEMETRY_PLATFORMS = ['web', 'android_direct', 'android_play', 'cli'] as const;

export const monthQuerySchema = z.string().regex(MONTH_REGEX, 'Expected YYYY-MM month format');

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(USERNAME_REGEX, 'Логин: 3-32 символа (латиница, цифры, ., _, -)'),
  displayName: z.string().trim().max(60).optional(),
  password: z.string().min(8, 'Пароль не короче 8 символов').max(128),
  inviteCode: z.string().trim().max(40).optional(),
  // Hidden honeypot trap field for simple spam bots
  website: z.string().max(200).optional()
});

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128)
});

export const passkeyRegisterOptionsSchema = z.object({
  deviceLabel: z.string().trim().max(80).optional()
});

export const passkeyRegisterVerifySchema = z.object({
  challengeId: z.string().trim().min(1).max(80),
  deviceLabel: z.string().trim().max(80).optional(),
  response: z.record(z.string(), z.unknown())
});

export const passkeyLoginOptionsSchema = z.object({
  username: z.string().trim().max(64).optional()
});

export const passkeyLoginVerifySchema = z.object({
  challengeId: z.string().trim().min(1).max(80),
  response: z.record(z.string(), z.unknown())
});

export const telegramAuthPayloadSchema = z.object({
  id: z
    .union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^\d{1,20}$/)])
    .transform((v) => String(v)),
  first_name: z.string().min(1).max(128),
  last_name: z.string().max(128).optional(),
  username: z.string().max(64).optional(),
  photo_url: z.string().max(512).optional(),
  auth_date: z
    .union([z.number().int().positive(), z.string().regex(/^\d{1,12}$/)])
    .transform((v) => Number(v)),
  hash: z.string().regex(/^[a-fA-F0-9]{64}$/)
});

export const telegramLoginSchema = telegramAuthPayloadSchema.extend({
  inviteCode: z.string().trim().max(40).optional()
});

export const telegramBotStartSchema = z.object({
  pkceChallenge: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{64}$/, 'Invalid PKCE challenge')
    .transform((v) => v.toLowerCase()),
  mode: z.enum(['login', 'link']).default('login'),
  deviceLabel: z.string().trim().max(80).optional(),
  inviteCode: z.string().trim().max(40).optional()
});

export const telegramBotExchangeSchema = z.object({
  stateToken: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{32}$/, 'Invalid state token')
    .transform((v) => v.toLowerCase()),
  pkceVerifier: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._~-]{32,128}$/, 'Invalid PKCE verifier'),
  inviteCode: z.string().trim().max(40).optional()
});

export const telegramNotificationsSchema = z.object({
  enabled: z.boolean()
});

export const notificationChannelSchema = z.enum(['app', 'telegram', 'both', 'off']);

export const updateNotificationPrefsSchema = z.object({
  channel: notificationChannelSchema.optional(),
  reminderTime: z.string().trim().regex(TIME_HHMM_REGEX, 'Expected HH:MM time format').optional(),
  debtorsEnabled: z.boolean().optional(),
  expensesEnabled: z.boolean().optional()
});

export const createInviteSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  maxUses: z.number().int().min(1).max(50).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional()
});

export const createLicenseKeySchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  plan: z.enum(['pro', 'owner_lifetime']).optional(),
  durationDays: z.number().int().min(1).max(3650).nullable().optional(),
  source: z.enum(['manual_gift', 'promo', 'web_payment']).optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional()
});

export const redeemLicenseKeySchema = z.object({
  code: z.string().trim().min(6).max(64)
});

export const createApiTokenSchema = z.object({
  label: z.string().trim().min(1).max(60)
});

const clientTagSchema = z.string().trim().min(1).max(24);

export const createClientSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Укажите имя клиента').max(80),
  phone: z.string().trim().max(40).optional().nullable(),
  telegram: z.string().trim().max(80).optional().nullable(),
  note: z.string().trim().max(240).optional().nullable(),
  tags: z.array(clientTagSchema).max(10).optional()
});

export const updateClientSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(40).optional().nullable(),
  telegram: z.string().trim().max(80).optional().nullable(),
  note: z.string().trim().max(240).optional().nullable(),
  tags: z.array(clientTagSchema).max(10).optional()
});

export const createEntrySchema = z.object({
  id: z.string().uuid().optional(),
  clientId: z.string().uuid().optional().nullable(),
  amount: z.number().finite().positive().max(100_000_000),
  status: z.enum(['pending', 'received']),
  source: z.string().trim().max(60).optional(),
  sender: z.string().trim().max(80).optional().nullable(),
  hours: z.number().finite().positive().max(744).optional().nullable(),
  hourlyRate: z.number().finite().positive().max(1_000_000).optional().nullable(),
  note: z.string().trim().max(240).optional().nullable(),
  createdAt: z.string().regex(DATE_REGEX).optional(),
  expectedAt: z.string().regex(DATE_REGEX).optional().nullable()
});

export const updateEntrySchema = z.object({
  clientId: z.string().uuid().optional().nullable(),
  amount: z.number().finite().positive().max(100_000_000).optional(),
  source: z.string().trim().min(1).max(60).optional(),
  sender: z.string().trim().max(80).optional().nullable(),
  hours: z.number().finite().positive().max(744).optional().nullable(),
  hourlyRate: z.number().finite().positive().max(1_000_000).optional().nullable(),
  note: z.string().trim().max(240).optional().nullable(),
  createdAt: z.string().regex(DATE_REGEX).optional(),
  receivedAt: z.string().regex(DATE_REGEX).optional().nullable(),
  expectedAt: z.string().regex(DATE_REGEX).optional().nullable()
});

export const receiveEntrySchema = z.object({
  paidAmount: z.number().finite().positive().max(100_000_000).optional(),
  receivedAt: z.string().regex(DATE_REGEX).optional()
});

export const toggleExpensePaidSchema = z.object({
  month: monthQuerySchema,
  targetPaid: z.boolean().optional()
});

export const expenseKindSchema = z.enum(['recurring', 'one_time']);

export const createExpenseSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(60),
    amount: z.number().finite().positive().max(100_000_000),
    kind: expenseKindSchema.optional().default('recurring'),
    billingDay: z.number().int().min(1).max(31).optional(),
    month: monthQuerySchema.optional().nullable(),
    expenseDate: z.string().regex(DATE_REGEX).optional().nullable()
  })
  .superRefine((data, ctx) => {
    if (data.kind === 'one_time') {
      if (!data.expenseDate && !data.month) {
        ctx.addIssue({
          code: 'custom',
          path: ['expenseDate'],
          message: 'One-time expense requires expenseDate or month'
        });
      }
    } else if (data.billingDay === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['billingDay'],
        message: 'Recurring expense requires billingDay (1-31)'
      });
    }
  });

export const updateExpenseSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  amount: z.number().finite().positive().max(100_000_000).optional(),
  kind: expenseKindSchema.optional(),
  billingDay: z.number().int().min(1).max(31).optional(),
  month: monthQuerySchema.optional().nullable(),
  expenseDate: z.string().regex(DATE_REGEX).optional().nullable()
});

export const senderRuleRoleSchema = z.enum(['work', 'personal', 'colleague_split', 'ignore']);

export const createSenderRuleSchema = z.object({
  senderName: z.string().trim().min(1).max(80),
  role: senderRuleRoleSchema,
  defaultSource: z.string().trim().max(60).optional().nullable()
});

export const reconcileOperationSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  date: z.string().regex(DATE_REGEX),
  amount: z
    .number()
    .finite()
    .refine((v) => v !== 0 && Math.abs(v) <= 100_000_000, 'Amount must be non-zero'),
  direction: z.enum(['in', 'out']).optional(),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(160).optional().nullable(),
  description: z.string().trim().max(240).optional().nullable(),
  message: z.string().trim().max(240).optional().nullable(),
  category: z.string().trim().max(80).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  telegram: z.string().trim().max(80).optional().nullable()
});

export const reconcilePreviewSchema = z.object({
  operations: z.array(reconcileOperationSchema).min(1).max(200),
  month: monthQuerySchema.optional()
});

export const manualReconcileActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('mark_received'),
    entryId: z.string().min(1),
    receivedAt: z.string().regex(DATE_REGEX).optional()
  }),
  z.object({
    type: z.literal('partial_pay'),
    entryId: z.string().min(1),
    paidAmount: z.number().finite().positive().max(100_000_000),
    receivedAt: z.string().regex(DATE_REGEX).optional()
  }),
  z.object({
    type: z.literal('add_received'),
    amount: z.number().finite().positive().max(100_000_000),
    source: z.string().trim().min(1).max(60),
    sender: z.string().trim().max(80).optional().nullable(),
    clientId: z.string().uuid().optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    telegram: z.string().trim().max(80).optional().nullable(),
    note: z.string().trim().max(240).optional().nullable(),
    receivedAt: z.string().regex(DATE_REGEX).optional()
  }),
  z.object({
    type: z.literal('add_pending'),
    amount: z.number().finite().positive().max(100_000_000),
    source: z.string().trim().min(1).max(60),
    sender: z.string().trim().max(80).optional().nullable(),
    clientId: z.string().uuid().optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    telegram: z.string().trim().max(80).optional().nullable(),
    note: z.string().trim().max(240).optional().nullable(),
    createdAt: z.string().regex(DATE_REGEX).optional(),
    expectedAt: z.string().regex(DATE_REGEX).optional().nullable()
  }),
  z.object({
    type: z.literal('mark_expense_paid'),
    expenseId: z.string().min(1),
    month: monthQuerySchema,
    paidAt: z.string().regex(DATE_REGEX).optional()
  })
]);

export const reconcileApplySchema = z
  .object({
    proposalId: z.string().trim().min(1).optional(),
    approvedItemIds: z.array(z.string().min(1)).optional(),
    actions: z.array(manualReconcileActionSchema).min(1).max(200).optional()
  })
  .refine((data) => Boolean(data.proposalId || data.actions), {
    message: 'Either proposalId or actions must be provided'
  });

export const syncOperationSchema = z.discriminatedUnion('kind', [
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('add_entry'),
    payload: createEntrySchema
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('mark_received'),
    payload: z.object({
      entryId: z.string().trim().min(1).max(120),
      paidAmount: z.number().finite().positive().max(100_000_000).optional(),
      receivedAt: z.string().regex(DATE_REGEX).optional()
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('update_entry'),
    payload: updateEntrySchema.extend({
      entryId: z.string().trim().min(1).max(120)
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('delete_entry'),
    payload: z.object({
      entryId: z.string().trim().min(1).max(120)
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('reopen_entry'),
    payload: z.object({
      entryId: z.string().trim().min(1).max(120)
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('toggle_expense_paid'),
    payload: z.object({
      expenseId: z.string().trim().min(1).max(120),
      month: monthQuerySchema,
      targetPaid: z.boolean().optional()
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('create_expense'),
    payload: createExpenseSchema
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('update_expense'),
    payload: updateExpenseSchema.extend({
      expenseId: z.string().trim().min(1).max(120)
    })
  }),
  z.object({
    clientOpId: z.string().trim().min(4).max(120),
    kind: z.literal('delete_expense'),
    payload: z.object({
      expenseId: z.string().trim().min(1).max(120)
    })
  })
]);

export const syncBatchSchema = z.object({
  operations: z.array(syncOperationSchema).min(1).max(100)
});

export const telemetryEventSchema = z.object({
  event: z.enum(TELEMETRY_EVENTS),
  appVersion: z.string().trim().regex(/^[0-9A-Za-z._-]{1,24}$/).optional(),
  platform: z.enum(TELEMETRY_PLATFORMS).optional()
});

export const undoSchema = z.object({
  actionId: z.string().trim().min(1).optional()
});

export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(128).optional(),
  confirmText: z.string().trim().max(40).optional(),
  confirmSession: z.boolean().optional()
});

export const exportFormatSchema = z.enum(['json', 'csv']);
