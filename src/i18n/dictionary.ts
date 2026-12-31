import type { ResolvedLangMode } from '../types/finance.js';

export interface CopyDictionary {
  locale: 'ru-RU' | 'en-US';
  months: readonly string[];
  monthsShort: readonly string[];
  monthsGrid: readonly string[];
  weekdaysShort: readonly string[];
  chipToday: string;
  datePickerTitle: string;
  prevYearAria: string;
  nextYearAria: string;
  expectedMorePrefix: string;
  allPaidUp: string;
  expensesTitle: string;
  netAfterExpensesPrefix: string;
  afterExpensesLabel: string;
  expensesEmptySubtitle: string;
  expensesAllPaidSubtitle: string;
  waitingTitle: string;
  waitingOpenSheetAria: string;
  waitingSheetAddDebt: string;
  waitingSearchPlaceholder: string;
  waitingSearchEmpty: string;
  waitingOverdueEmpty: string;
  waitingFilterAll: string;
  waitingFilterOverdue: string;
  waitingFilterByDate: string;
  recordsCount: (n: number) => string;
  markReceived: string;
  partialAction: string;
  waitingEmpty: string;
  waitingEmptyHint: string;
  sincePrefix: string;
  expectedByPrefix: string;
  dueTodayLabel: string;
  duePassedLabel: string;
  navHome: string;
  navHistory: string;
  navClients: string;
  navCalendar: string;
  navSettings: string;
  addIncomeCta: string;
  historyTitle: string;
  historyEmpty: string;
  historySearchPlaceholder: string;
  historySearchClearAria: string;
  historySearchEmpty: string;
  historyFilteredCount: (shown: number, total: number) => string;
  settingsTitle: string;
  settingsSectionAppearance: string;
  settingsSectionNotifications: string;
  settingsSectionAccount: string;
  settingsSectionData: string;
  themeLabel: string;
  themeAura: string;
  themeWhite: string;
  themeSwiss: string;
  cornersLabel: string;
  cornersSquircle: string;
  cornersRound: string;
  currencyLabel: string;
  languageLabel: string;
  langAuto: string;
  langRu: string;
  langEn: string;
  langRuEn: string;
  expensesSheetTitle: string;
  expensesPaidCount: (paid: number, total: number) => string;
  billingDayLabel: (day: number) => string;
  expenseAddToggle: string;
  expenseKindOneTime: string;
  expenseKindRecurring: string;
  expenseNameLabel: string;
  expenseNamePlaceholder: string;
  expenseOneTimeNamePlaceholder: string;
  expenseAmountLabel: (symbol: string) => string;
  expenseDayLabel: string;
  expenseDateLabel: string;
  expenseOneTimeBadge: string;
  expensesGroupOneTime: string;
  expensesGroupRecurring: string;
  expenseAddSubmit: string;
  expenseEditAria: (name: string) => string;
  expenseEditSubmit: string;
  expenseUpdatedToast: (name: string) => string;
  expenseDeleteAria: (name: string) => string;
  expenseDeletedToast: (name: string) => string;
  expenseAddedToast: (name: string) => string;
  calendarTitle: string;
  backToCurrentMonth: string;
  addTitle: string;
  statusPending: string;
  statusReceived: string;
  modeAmount: string;
  modeHourly: string;
  amountLabel: string;
  amountPlaceholder: string;
  hoursLabel: string;
  rateLabel: (symbol: string) => string;
  sourceLabel: string;
  sourcePresets: readonly string[];
  sourceOtherLabel: string;
  customSourcePlaceholder: string;
  quickAddMoreDetails: string;
  quickAddLessDetails: string;
  quickAddAmountAria: (symbol: string) => string;
  senderLabel: string;
  senderPlaceholder: string;
  dateLabel: string;
  receivedDateLabel: string;
  expectedDateLabel: string;
  chipNoDueDate: string;
  chipTomorrow: string;
  chipFriday: string;
  chipWeekEnd: string;
  chipPickDate: string;
  noteLabel: string;
  notePlaceholder: string;
  saveEntry: string;
  undoLabel: string;
  receivedToast: (source: string, amountText: string) => string;
  addedToast: (source: string, amountText: string) => string;
  partialTitle: string;
  partialHeaderPrefix: string;
  partialRemaining: string;
  partialFullChip: string;
  partialConfirm: string;
  entryTabPay: string;
  entryTabEdit: string;
  entryEditTitle: string;
  entryPaidProgress: (paidText: string, totalText: string) => string;
  entryRemainingOf: (totalText: string) => string;
  entrySaveChanges: string;
  entryDeleteBtn: string;
  entryReopenBtn: string;
  entryUpdatedToast: string;
  entryDeletedToast: (label: string) => string;
  entryReopenedToast: (label: string) => string;
  entryAmountBelowPaidError: (paidText: string) => string;
  historyEditHintAria: (source: string) => string;
  closeLabel: string;
  prevMonthAria: string;
  nextMonthAria: string;
  openCalendarAria: string;
  openSettingsAria: string;
  loadError: string;
  retryLabel: string;
  // Auth, Passkey, PIN, Invites, Tokens, Offline
  authSubtitle: string;
  authOwnerSetupTitle: string;
  authRegisterTitle: string;
  authLoginTitle: string;
  authTabLogin: string;
  authTabRegister: string;
  authUsernameLabel: string;
  authUsernamePlaceholder: string;
  authPasswordLabel: string;
  authPasswordPlaceholder: string;
  authPasswordLoginPlaceholder: string;
  authInviteLabel: string;
  authInvitePlaceholder: string;
  authHaveInviteLink: string;
  authPasswordManagerHint: string;
  authErrorUsernameRequired: string;
  authErrorUsernameInvalid: string;
  authErrorPasswordRequired: string;
  authErrorPasswordShort: string;
  authErrorInviteRequired: string;
  authLoginSubmit: string;
  authRegisterSubmit: string;
  authOwnerSubmit: string;
  authPasskeyButton: string;
  authClosedHint: string;
  authSwitchToLoginPrefix: string;
  authSwitchToLoginAction: string;
  authSwitchToRegisterPrefix: string;
  authSwitchToRegisterAction: string;
  validationAmountPositive: string;
  validationExpenseFields: string;
  validationExpenseOneTimeFields: string;
  validationPinFourDigits: string;
  // Haptics & Notifications in Settings
  settingsHapticsLabel: string;
  hapticsOff: string;
  hapticsSoft: string;
  hapticsStrong: string;
  settingsNotificationsTitle: string;
  notifChannelLabel: string;
  notifChannelApp: string;
  notifChannelTelegram: string;
  notifChannelBoth: string;
  notifChannelOff: string;
  notifTimeLabel: string;
  notifDebtorsLabel: string;
  notifExpensesLabel: string;
  notifTestButton: string;
  notifTestTitle: string;
  notifTestBody: string;
  notifTestScheduledToast: string;
  notifTestWebPreviewToast: string;
  notifPermissionDeniedToast: string;
  notifPermissionDeniedHint: string;
  notifTelegramBotPendingHint: string;
  notifTelegramNotLinkedHint: string;
  pinEnterTitle: string;
  pinSetupTitle: string;
  pinConfirmTitle: string;
  pinWrongError: string;
  pinMismatchError: string;
  pinLockoutError: (seconds: number) => string;
  pinUnlockPasskey: string;
  pinLogoutButton: string;
  pinBackspaceAria: string;
  settingsAccountSection: string;
  settingsOwnerBadge: string;
  settingsUserBadge: string;
  settingsLockNow: string;
  settingsLogout: string;
  settingsLogoutOfflineWarn: (count: number) => string;
  settingsLogoutConfirm: string;
  settingsCancel: string;
  settingsSecuritySection: string;
  settingsPinLabel: string;
  settingsPinOn: string;
  settingsPinOff: string;
  settingsPinEnable: string;
  settingsPinChange: string;
  settingsPinDisable: string;
  settingsPinSave: string;
  settingsPinSavedToast: string;
  settingsPinDisabledToast: string;
  settingsPasskeysTitle: string;
  settingsPasskeyAdd: string;
  settingsPasskeyEmpty: string;
  settingsPasskeyAddedToast: string;
  settingsPasskeyDeletedToast: string;
  settingsInvitesTitle: string;
  settingsInviteLabelPlaceholder: string;
  settingsInviteCreate: string;
  settingsInviteCopyLink: string;
  settingsInviteCopied: string;
  settingsInviteEmpty: string;
  settingsInviteUses: (used: number, max: number) => string;
  settingsTokensTitle: string;
  settingsTokenLabelPlaceholder: string;
  settingsTokenCreate: string;
  settingsTokenOnceHint: string;
  settingsTokenCopy: string;
  settingsTokenEmpty: string;
  offlineBadge: string;
  offlinePendingCount: (n: number) => string;
  offlineSyncing: string;
  offlineSyncNow: string;
  offlineSavedLocallyToast: string;
  offlineSyncedToast: (n: number) => string;
  // Telegram & Top Toast
  authTelegramButton: string;
  authTelegramUnavailableToast: string;
  settingsTelegramTitle: string;
  settingsTelegramUnlinked: string;
  settingsTelegramBotPending: string;
  settingsTelegramLink: string;
  settingsTelegramUnlink: string;
  settingsTelegramNotifications: string;
  settingsTelegramLinkedToast: string;
  settingsTelegramUnlinkedToast: string;
  settingsTelegramNotifOnToast: string;
  settingsTelegramNotifOffToast: string;
  toastDismissAria: string;
  // v0.8.0: Clients, Contact Picker, AI Bank Import, Plan/License, Telemetry, Updates
  clientsSectionTitle: string;
  clientsAddBtn: string;
  clientsPickFromBookBtn: string;
  clientsNamePlaceholder: string;
  clientsPhonePlaceholder: string;
  clientsTelegramPlaceholder: string;
  clientsNotePlaceholder: string;
  clientsSaveBtn: string;
  clientsEmptyHint: string;
  clientsQuickNewChip: string;
  clientsLinkedLabel: string;
  clientsUnlinkChip: string;
  clientsSavedToast: (name: string) => string;
  clientsDeletedToast: (name: string) => string;
  clientsNameRequiredError: string;
  clientCallAction: string;
  clientTelegramAction: string;
  clientRemindAction: string;
  clientRemindCopiedToast: string;
  clientRemindTemplate: (name: string | null, amountText: string) => string;
  contactDisclaimerTitle: string;
  contactDisclaimerText: string;
  contactDisclaimerAndroidNote: string;
  contactDisclaimerWebNote: string;
  contactDisclaimerConfirmBtn: string;
  contactDisclaimerManualBtn: string;
  contactPickedToast: (name: string) => string;
  settingsAiImportTitle: string;
  settingsAiImportSubtitle: string;
  settingsAiImportCopyPrompt: string;
  settingsAiImportPromptCopied: string;
  settingsPlanOwner: string;
  settingsPlanPro: string;
  settingsPlanProBeta: string;
  settingsPlanSelfHosted: string;
  settingsPlanFree: string;
  settingsLicenseRedeemTitle: string;
  settingsLicensePlaceholder: string;
  settingsLicenseRedeemBtn: string;
  settingsLicenseRedeemedToast: string;
  settingsLicenseOwnerTitle: string;
  settingsLicenseCreate30d: string;
  settingsLicenseCreateLifetime: string;
  settingsLicenseCreatedToast: string;
  settingsLicenseCopyCode: string;
  settingsLicenseEmpty: string;
  settingsTelemetryTitle: string;
  settingsTelemetryLabel: string;
  settingsTelemetryHint: string;
  settingsOwnerMetricsTitle: string;
  settingsOwnerMetricsUsers: string;
  settingsOwnerMetricsPro: string;
  settingsOwnerMetricsToday: string;
  settingsOwnerMetrics7d: string;
  updateAvailableLabel: (version: string) => string;
  updateSheetTitle: (version: string) => string;
  updateSheetSubtitle: string;
  updateSheetNotesLabel: string;
  updateInstallBtn: string;
  updateLaterBtn: string;
  updateDownloadBtn: string;
  updateCheckBtn: string;
  updateUpToDateToast: string;
  // v0.9.0: Clients tab & detail sheet, Privacy, Account Deletion & Export
  clientsCountText: (n: number) => string;
  clientsSearchPlaceholder: string;
  clientsSearchEmpty: string;
  clientsNewBtn: string;
  clientsExpectedPrefix: string;
  clientsNoActiveDebt: string;
  clientsOpenAction: string;
  clientsAddDebtCta: string;
  clientsActiveDebtsTitle: string;
  clientsPaidHistoryTitle: string;
  clientsNoEntriesHint: string;
  clientsEditTitle: string;
  clientsNewTitle: string;
  clientsDeleteConfirmTitle: string;
  clientsDeleteConfirmHint: string;
  clientsDeleteBtn: string;
  clientsRemindCheckinTemplate: (name: string) => string;
  quickAddStatusReceivedAlt: string;
  settingsExportSection: string;
  settingsExportJsonBtn: string;
  settingsExportCsvBtn: string;
  settingsExportDoneToast: (format: string) => string;
  settingsExportErrorToast: string;
  privacyPolicyLink: string;
  deleteAccountBtn: string;
  deleteAccountSheetTitle: string;
  deleteAccountSheetWarning: string;
  deleteAccountPasswordPlaceholder: string;
  deleteAccountNoPasswordToggle: string;
  deleteAccountUsePasswordToggle: string;
  deleteAccountConfirmSessionLabel: string;
  deleteAccountSubmitBtn: string;
  deleteAccountDoneToast: string;
  deleteAccountConfirmRequired: string;
  deleteAccountWebLink: string;
  // v0.9.2: Telegram Bot Deep-Link Auth & Desktop Split-View
  tgBotLoginTitle: (bot: string) => string;
  tgBotLinkTitle: (bot: string) => string;
  tgBotNativeHint: string;
  tgBotWebQrHint: string;
  tgBotStartingStatus: string;
  tgBotWaitingStatus: string;
  tgBotConfirmedStatus: string;
  tgBotCancelledStatus: string;
  tgBotExpiredStatus: string;
  tgBotErrorGeneric: string;
  tgBotOpenDesktopBtn: string;
  tgBotOpenAgainBtn: string;
  desktopSelectClientHint: string;
  desktopSelectEntryHint: string;
  desktopEntryDetailsTitle: string;
  // v0.9.7: Aura Multi / Classic / Mono palettes, QuickAdd 1D, Ultra-minimal Pay, Client Tags
  auraPaletteLabel: string;
  auraPaletteMulti: string;
  auraPaletteMultiSub: string;
  auraPaletteClassic: string;
  auraPaletteClassicSub: string;
  auraPaletteMono: string;
  auraPaletteMonoSub: string;
  monoAccentLabel: string;
  monoAccentRose: string;
  monoAccentGreen: string;
  monoAccentCobalt: string;
  monoAccentPeach: string;
  whenExpectPaymentLabel: string;
  senderSearchPlaceholder: string;
  clientAutoCreateHint: (name: string) => string;
  clientAutoCreatedToast: string;
  stepDecreaseAria: string;
  stepIncreaseAria: string;
  partialToggleLabel: string;
  partialRemainingText: (amountText: string) => string;
  partialFullCloseText: string;
  partialAmountAria: string;
  editClientNameAria: string;
  editEntryDateAria: string;
  entryMoreOptionsAria: string;
  entryFallbackTitle: string;
  clientRemindSharedToast: string;
  clientsOfflineHint: string;
  clientsOfflineEntriesNote: string;
  clientsTagsLabel: string;
  clientsTagsPlaceholder: string;
  clientsTagAddAria: string;
  clientsTagRemoveAria: (tag: string) => string;
  clientsAllTagsChip: string;
  expensesEmptyStateTitle: string;
  expensesEmptyStateHint: string;
  expenseDeleteConfirmBtn: string;
  historyDeleteConfirmBtn: string;
  settingsExportCopiedToast: (fmt: string) => string;
  settingsAiImportPrompt: string;
  settingsLicenseLabel30d: string;
  settingsLicenseLabelLifetime: string;
  notifEntryTitle: string;
  notifEntryBody: (label: string, amountText: string) => string;
  notifExpenseTitle: string;
  notifExpenseBody: (name: string, amountText: string, day: number) => string;
  errorSaveGeneric: string;
  errorDeleteGeneric: string;
  errorReopenGeneric: string;
  errorClientSaveGeneric: string;
  errorActionGeneric: string;
  errorAuthLoginGeneric: string;
  errorAuthRegisterGeneric: string;
  errorPasskeyGeneric: string;
  errorTelegramUnlinkGeneric: string;
  errorTelegramNotifGeneric: string;
  errorPinSaveGeneric: string;
  errorDeleteAccountGeneric: string;
  errorLicenseRedeemGeneric: string;
  errorLicenseCreateGeneric: string;
}

const RU_MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь'
] as const;

const RU_MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек'
] as const;

const RU_MONTHS_GRID = [
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек'
] as const;

const RU_WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;
const EN_WEEKDAYS_SHORT = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

const EN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
] as const;

const EN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const;

function ruRecordsPlural(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} запись`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} записи`;
  return `${n} записей`;
}

function ruClientsPlural(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} клиент`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} клиента`;
  return `${n} клиентов`;
}

const RU_BASE: CopyDictionary = {
  locale: 'ru-RU',
  months: RU_MONTHS,
  monthsShort: RU_MONTHS_SHORT,
  monthsGrid: RU_MONTHS_GRID,
  weekdaysShort: RU_WEEKDAYS_SHORT,
  chipToday: 'Сегодня',
  datePickerTitle: 'Выбор даты',
  prevYearAria: 'Предыдущий год',
  nextYearAria: 'Следующий год',
  expectedMorePrefix: 'Ожидается еще',
  allPaidUp: 'Ожидаемых выплат нет',
  expensesTitle: 'Расходы',
  netAfterExpensesPrefix: 'Чистыми:',
  afterExpensesLabel: 'После расходников:',
  expensesEmptySubtitle: 'Без списаний',
  expensesAllPaidSubtitle: 'Все оплачены',
  waitingTitle: 'Ожидается оплата',
  waitingOpenSheetAria: 'Открыть список ожидающих оплат',
  waitingSheetAddDebt: 'Добавить долг',
  waitingSearchPlaceholder: 'Поиск по клиенту, сумме...',
  waitingSearchEmpty: 'Ничего не найдено',
  waitingOverdueEmpty: 'Просроченных долгов нет',
  waitingFilterAll: 'Все',
  waitingFilterOverdue: 'Просрочено',
  waitingFilterByDate: 'По дате',
  recordsCount: ruRecordsPlural,
  markReceived: 'Пришло',
  partialAction: 'Частичная оплата',
  waitingEmpty: 'Все выплаты получены',
  waitingEmptyHint: 'Новые долги и смены появятся здесь сразу после добавления',
  sincePrefix: 'с',
  expectedByPrefix: 'до',
  dueTodayLabel: 'проверить сегодня',
  duePassedLabel: 'пора проверить',
  navHome: 'Главная',
  navHistory: 'История',
  navClients: 'Клиенты',
  navCalendar: 'Календарь',
  navSettings: 'Настройки',
  addIncomeCta: 'Доход',
  historyTitle: 'Поступления за месяц',
  historyEmpty: 'В этом месяце поступлений пока нет',
  historySearchPlaceholder: 'Поиск по сумме, человеку...',
  historySearchClearAria: 'Очистить поиск',
  historySearchEmpty: 'Ничего не найдено',
  historyFilteredCount: (shown, total) => `${shown} из ${total}`,
  settingsTitle: 'Настройки',
  settingsSectionAppearance: 'Внешний вид',
  settingsSectionNotifications: 'Уведомления и отклик',
  settingsSectionAccount: 'Аккаунт и безопасность',
  settingsSectionData: 'Данные и система',
  themeLabel: 'Тема оформления',
  themeAura: 'Aura Dark',
  themeWhite: 'Светлая',
  themeSwiss: 'Warm Swiss',
  cornersLabel: 'Скругления углов',
  cornersSquircle: 'iOS Squircle',
  cornersRound: 'Обычные',
  currencyLabel: 'Валюта',
  languageLabel: 'Язык интерфейса',
  langAuto: 'Авто',
  langRu: 'RU',
  langEn: 'EN',
  langRuEn: 'RU + EN',
  expensesSheetTitle: 'Расходники и подписки',
  expensesPaidCount: (paid, total) => `Оплачено ${paid} из ${total}`,
  billingDayLabel: (day) => `${day}-е число`,
  expenseAddToggle: 'Добавить расход',
  expenseKindOneTime: 'Разовый',
  expenseKindRecurring: 'Ежемесячный',
  expenseNameLabel: 'Название',
  expenseNamePlaceholder: 'Интернет, сервер, подписка',
  expenseOneTimeNamePlaceholder: 'Бензин, перекус на смене...',
  expenseAmountLabel: (symbol) => `Сумма, ${symbol}`,
  expenseDayLabel: 'День списания',
  expenseDateLabel: 'Дата расхода',
  expenseOneTimeBadge: 'Разовый',
  expensesGroupOneTime: 'Разовые в этом месяце',
  expensesGroupRecurring: 'Ежемесячные',
  expenseAddSubmit: 'Добавить',
  expenseEditAria: (name) => `Изменить расходник ${name}`,
  expenseEditSubmit: 'Сохранить',
  expenseUpdatedToast: (name) => `Расходник "${name}" обновлен`,
  expenseDeleteAria: (name) => `Удалить расходник ${name}`,
  expenseDeletedToast: (name) => `Расходник "${name}" удален`,
  expenseAddedToast: (name) => `Расходник "${name}" добавлен`,
  calendarTitle: 'Выбор месяца',
  backToCurrentMonth: 'Текущий месяц',
  addTitle: 'Новая запись',
  statusPending: 'В ожидании',
  statusReceived: 'Получено',
  modeAmount: 'Сумма',
  modeHourly: 'Почасовка',
  amountLabel: 'Сумма',
  amountPlaceholder: '0',
  hoursLabel: 'Часы',
  rateLabel: (symbol) => `Ставка, ${symbol}/ч`,
  sourceLabel: 'Источник',
  sourcePresets: ['Зарплата', 'Подработка', 'Долг', 'Другое'] as const,
  sourceOtherLabel: 'Другое',
  customSourcePlaceholder: 'Свой источник (Фриланс, Премия...)',
  quickAddMoreDetails: 'Еще детали',
  quickAddLessDetails: 'Скрыть детали',
  quickAddAmountAria: (symbol) => `Сумма (${symbol})`,
  senderLabel: 'От кого',
  senderPlaceholder: 'Имя или компания',
  dateLabel: 'Дата записи',
  receivedDateLabel: 'Дата получения',
  expectedDateLabel: 'Ожидается к',
  chipNoDueDate: 'Без срока',
  chipTomorrow: 'Завтра',
  chipFriday: 'Пятница',
  chipWeekEnd: 'Конец недели',
  chipPickDate: 'Дата',
  noteLabel: 'Заметка',
  notePlaceholder: 'Короткий комментарий',
  saveEntry: 'Сохранить',
  undoLabel: 'Отменить',
  receivedToast: (source, amountText) => `${source}: ${amountText} зачислено`,
  addedToast: (source, amountText) => `${source}: ${amountText} сохранено`,
  partialTitle: 'Частичная оплата',
  partialHeaderPrefix: 'Оплата',
  partialRemaining: 'Осталось',
  partialFullChip: 'Остаток',
  partialConfirm: 'Засчитать',
  entryTabPay: 'Оплата',
  entryTabEdit: 'Изменить',
  entryEditTitle: 'Запись',
  entryPaidProgress: (paidText, totalText) => `Внесено ${paidText} из ${totalText}`,
  entryRemainingOf: (totalText) => `из ${totalText}`,
  entrySaveChanges: 'Сохранить',
  entryDeleteBtn: 'Удалить',
  entryReopenBtn: 'В ожидание',
  entryUpdatedToast: 'Запись обновлена',
  entryDeletedToast: (label) => `${label}: удалено`,
  entryReopenedToast: (label) => `${label}: возвращено в ожидание`,
  entryAmountBelowPaidError: (paidText) => `Сумма должна быть больше уже внесенных ${paidText}`,
  historyEditHintAria: (source) => `Открыть запись ${source}`,
  closeLabel: 'Закрыть',
  prevMonthAria: 'Предыдущий месяц',
  nextMonthAria: 'Следующий месяц',
  openCalendarAria: 'Открыть выбор месяца',
  openSettingsAria: 'Открыть настройки',
  loadError: 'Не удалось загрузить данные. Проверь соединение с сервером.',
  retryLabel: 'Повторить',
  authSubtitle: 'Учет доходов и выплат',
  authOwnerSetupTitle: 'Настройка владельца',
  authRegisterTitle: 'Регистрация',
  authLoginTitle: 'Вход',
  authTabLogin: 'Вход',
  authTabRegister: 'Создать аккаунт',
  authUsernameLabel: 'Логин',
  authUsernamePlaceholder: 'Логин',
  authPasswordLabel: 'Пароль',
  authPasswordPlaceholder: 'Пароль (от 8 символов)',
  authPasswordLoginPlaceholder: 'Пароль',
  authInviteLabel: 'Код приглашения',
  authInvitePlaceholder: 'Код приглашения',
  authHaveInviteLink: 'Есть приглашение?',
  authPasswordManagerHint: 'Поддержка Samsung Pass, Google, Apple, Bitwarden',
  authErrorUsernameRequired: 'Введите логин',
  authErrorUsernameInvalid: 'Логин: 3-32 символа (латиница, цифры, ., _, -)',
  authErrorPasswordRequired: 'Введите пароль',
  authErrorPasswordShort: 'Пароль не короче 8 символов',
  authErrorInviteRequired: 'Введите код приглашения',
  authLoginSubmit: 'Войти',
  authRegisterSubmit: 'Создать аккаунт',
  authOwnerSubmit: 'Создать аккаунт',
  authPasskeyButton: 'Войти по отпечатку / Passkey',
  authClosedHint: 'Регистрация по приглашению закрыта администратором.',
  authSwitchToLoginPrefix: 'Уже есть аккаунт?',
  authSwitchToLoginAction: 'Войти',
  authSwitchToRegisterPrefix: 'Нет аккаунта?',
  authSwitchToRegisterAction: 'Создать аккаунт',
  validationAmountPositive: 'Укажите сумму больше 0',
  validationExpenseFields: 'Укажите название, сумму и день (1-31)',
  validationExpenseOneTimeFields: 'Укажите название, сумму и дату',
  validationPinFourDigits: 'Введите ровно 4 цифры',
  settingsHapticsLabel: 'Виброотдача',
  hapticsOff: 'Выкл',
  hapticsSoft: 'Мягкая',
  hapticsStrong: 'Сильная',
  settingsNotificationsTitle: 'Уведомления',
  notifChannelLabel: 'Канал напоминаний',
  notifChannelApp: 'Приложение',
  notifChannelTelegram: 'Telegram',
  notifChannelBoth: 'Оба',
  notifChannelOff: 'Выкл',
  notifTimeLabel: 'Время напоминания',
  notifDebtorsLabel: 'Должники и выплаты',
  notifExpensesLabel: 'Дни списания расходников',
  notifTestButton: 'Проверить уведомление',
  notifTestTitle: 'IncomeCheck - Проверка',
  notifTestBody: 'Напоминания о выплатах и расходниках работают',
  notifTestScheduledToast: 'Тестовое уведомление отправлено',
  notifTestWebPreviewToast: 'Проверка уведомления (в APK приходит системный пуш)',
  notifPermissionDeniedToast: 'Нет разрешения на уведомления в системе',
  notifPermissionDeniedHint: 'Разрешите уведомления в системных настройках Android',
  notifTelegramBotPendingHint: 'Telegram-бот еще не подключен на сервере',
  notifTelegramNotLinkedHint: 'Привяжите Telegram выше, чтобы получать напоминания в боте',
  pinEnterTitle: 'Введите PIN-код',
  pinSetupTitle: 'Придумайте 4-значный PIN',
  pinConfirmTitle: 'Повторите 4-значный PIN',
  pinWrongError: 'Неверный PIN-код',
  pinMismatchError: 'Коды не совпали, попробуйте снова',
  pinLockoutError: (seconds) => `Слишком много попыток. Подождите ${seconds} с.`,
  pinUnlockPasskey: 'Войти по отпечатку',
  pinLogoutButton: 'Выйти из аккаунта',
  pinBackspaceAria: 'Стереть цифру',
  settingsAccountSection: 'Аккаунт',
  settingsOwnerBadge: 'Владелец',
  settingsUserBadge: 'Участник',
  settingsLockNow: 'Заблокировать',
  settingsLogout: 'Выйти',
  settingsLogoutOfflineWarn: (count) =>
    `Есть неотправленные офлайн-действия (${count}). При выходе они удалятся с устройства.`,
  settingsLogoutConfirm: 'Все равно выйти',
  settingsCancel: 'Отмена',
  settingsSecuritySection: 'Безопасность и вход',
  settingsPinLabel: 'Локальный PIN-код',
  settingsPinOn: 'Включен на этом устройстве',
  settingsPinOff: 'Выключен',
  settingsPinEnable: 'Включить',
  settingsPinChange: 'Сменить',
  settingsPinDisable: 'Отключить',
  settingsPinSave: 'Сохранить PIN',
  settingsPinSavedToast: 'Локальный PIN-код сохранен',
  settingsPinDisabledToast: 'Локальный PIN-код отключен',
  settingsPasskeysTitle: 'Отпечаток / Passkey',
  settingsPasskeyAdd: 'Подключить',
  settingsPasskeyEmpty: 'Нет подключенных устройств',
  settingsPasskeyAddedToast: 'Passkey подключен',
  settingsPasskeyDeletedToast: 'Passkey удален',
  settingsInvitesTitle: 'Пригласить человека',
  settingsInviteLabelPlaceholder: 'Кому (например, Друг)',
  settingsInviteCreate: 'Создать приглашение',
  settingsInviteCopyLink: 'Скопировать ссылку',
  settingsInviteCopied: 'Скопировано',
  settingsInviteEmpty: 'Активных приглашений пока нет',
  settingsInviteUses: (used, max) => `Использовано ${used} из ${max}`,
  settingsTokensTitle: 'Ключ для CLI / AI',
  settingsTokenLabelPlaceholder: 'Название ключа (ПК, AI-сверка)',
  settingsTokenCreate: 'Создать ключ',
  settingsTokenOnceHint: 'Сохраните ключ сейчас - повторно он не показывается.',
  settingsTokenCopy: 'Скопировать ключ',
  settingsTokenEmpty: 'Ключей пока нет',
  offlineBadge: 'Офлайн',
  offlinePendingCount: (n) => `${n} не отправлено`,
  offlineSyncing: 'Синхронизация...',
  offlineSyncNow: 'Отправить',
  offlineSavedLocallyToast: 'Сохранено локально, отправится при сети',
  offlineSyncedToast: (n) => `Синхронизировано действий: ${n}`,
  authTelegramButton: 'Войти через Telegram',
  authTelegramUnavailableToast: 'Telegram-бот пока не настроен',
  settingsTelegramTitle: 'Telegram',
  settingsTelegramUnlinked: 'Не привязан',
  settingsTelegramBotPending: 'Бот еще не подключен',
  settingsTelegramLink: 'Привязать Telegram',
  settingsTelegramUnlink: 'Отвязать',
  settingsTelegramNotifications: 'Уведомления в Telegram (скоро)',
  settingsTelegramLinkedToast: 'Telegram привязан',
  settingsTelegramUnlinkedToast: 'Telegram отвязан',
  settingsTelegramNotifOnToast: 'Уведомления в Telegram включены',
  settingsTelegramNotifOffToast: 'Уведомления в Telegram выключены',
  toastDismissAria: 'Скрыть уведомление',
  clientsSectionTitle: 'Клиенты',
  clientsAddBtn: 'Добавить',
  clientsPickFromBookBtn: 'Из книги',
  clientsNamePlaceholder: 'Имя или компания',
  clientsPhonePlaceholder: 'Телефон (+7 999 000-00-00)',
  clientsTelegramPlaceholder: 'Telegram (@username)',
  clientsNotePlaceholder: 'Короткая заметка',
  clientsSaveBtn: 'Сохранить клиента',
  clientsEmptyHint: 'Добавьте клиентов для звонка и напоминаний в 1 тап',
  clientsQuickNewChip: 'Новый клиент',
  clientsLinkedLabel: 'Клиент',
  clientsUnlinkChip: 'Без клиента',
  clientsSavedToast: (name) => `Клиент "${name}" сохранен`,
  clientsDeletedToast: (name) => `Клиент "${name}" удален`,
  clientsNameRequiredError: 'Укажите имя клиента',
  clientCallAction: 'Позвонить',
  clientTelegramAction: 'Telegram',
  clientRemindAction: 'Напомнить',
  clientRemindCopiedToast: 'Текст напоминания скопирован',
  clientRemindTemplate: (name, amountText) =>
    name
      ? `Привет, ${name}! Напоминаю про оплату ${amountText}. Удобно перевести сегодня?`
      : `Привет! Напоминаю про оплату ${amountText}. Удобно перевести сегодня?`,
  contactDisclaimerTitle: 'Выбор контакта',
  contactDisclaimerText:
    'Доступ нужен только чтобы выбрать имя и номер одного клиента; вся телефонная книга на сервер не отправляется.',
  contactDisclaimerAndroidNote:
    'Откроется системный выбор Android для одного контакта без доступа к остальным номерам.',
  contactDisclaimerWebNote:
    'В браузере контакты вводятся вручную - номер и Telegram сохраняются только в вашем аккаунте.',
  contactDisclaimerConfirmBtn: 'Выбрать контакт',
  contactDisclaimerManualBtn: 'Ввести вручную',
  contactPickedToast: (name) => `Контакт "${name}" подставлен`,
  settingsAiImportTitle: 'Импорт из банка через ИИ',
  settingsAiImportSubtitle:
    'Сбер, Т-Банк, Альфа, ВТБ, Ozon и др. (CSV/JSON или открытая вкладка) по протоколу Proposal / Confirm / Undo. Логины, пароли и коды в чат не передаются.',
  settingsAiImportCopyPrompt: 'Скопировать промпт для ИИ',
  settingsAiImportPromptCopied: 'Промпт для ИИ-импорта скопирован',
  settingsPlanOwner: 'Owner',
  settingsPlanPro: 'Pro',
  settingsPlanProBeta: 'Pro (Beta)',
  settingsPlanSelfHosted: 'Self-hosted',
  settingsPlanFree: 'Free',
  settingsLicenseRedeemTitle: 'Активация ключа Pro',
  settingsLicensePlaceholder: 'XXXX-XXXX-XXXX',
  settingsLicenseRedeemBtn: 'Активировать',
  settingsLicenseRedeemedToast: 'Доступ Pro активирован',
  settingsLicenseOwnerTitle: 'Ключи Pro (подарки и тестеры)',
  settingsLicenseCreate30d: 'Pro 30 дн.',
  settingsLicenseCreateLifetime: 'Pro навсегда',
  settingsLicenseCreatedToast: 'Ключ Pro создан',
  settingsLicenseCopyCode: 'Скопировать ключ',
  settingsLicenseEmpty: 'Активных ключей пока нет',
  settingsTelemetryTitle: 'Приватность и статистика',
  settingsTelemetryLabel: 'Анонимная статистика',
  settingsTelemetryHint: 'Только счетчики версий и экранов - без IP, сумм и имен',
  settingsOwnerMetricsTitle: 'Сводка владельца',
  settingsOwnerMetricsUsers: 'Аккаунты',
  settingsOwnerMetricsPro: 'Pro',
  settingsOwnerMetricsToday: 'Сегодня',
  settingsOwnerMetrics7d: 'За 7 дней',
  updateAvailableLabel: (version) => `Доступна версия v${version.replace(/^v/i, '')}`,
  updateSheetTitle: (version) => `Доступна версия v${version.replace(/^v/i, '')}`,
  updateSheetSubtitle: 'Свежий релиз готов к установке поверх текущей версии без потери данных.',
  updateSheetNotesLabel: 'Что нового',
  updateInstallBtn: 'Скачать и установить',
  updateLaterBtn: 'Позже',
  updateDownloadBtn: 'Скачать APK',
  updateCheckBtn: 'Проверить обновления',
  updateUpToDateToast: 'Установлена актуальная версия',
  clientsCountText: ruClientsPlural,
  clientsSearchPlaceholder: 'Поиск по имени, телефону, Telegram...',
  clientsSearchEmpty: 'Клиенты не найдены',
  clientsNewBtn: 'Клиент',
  clientsExpectedPrefix: 'Ожидается:',
  clientsNoActiveDebt: 'Нет активных долгов',
  clientsOpenAction: 'Открыть',
  clientsAddDebtCta: 'Навесить долг / чек',
  clientsActiveDebtsTitle: 'Ожидают оплаты',
  clientsPaidHistoryTitle: 'Оплаченные чеки',
  clientsNoEntriesHint: 'По этому клиенту пока нет чеков и выплат',
  clientsEditTitle: 'Редактировать клиента',
  clientsNewTitle: 'Новый клиент',
  clientsDeleteConfirmTitle: 'Удалить клиента?',
  clientsDeleteConfirmHint: 'Записи доходов и долгов останутся в истории, снимется только связь с карточкой.',
  clientsDeleteBtn: 'Удалить клиента',
  clientsRemindCheckinTemplate: (name) =>
    `Привет, ${name}! Напоминаю про оплату по договоренности. Удобно перевести сегодня?`,
  quickAddStatusReceivedAlt: 'Уже пришло',
  settingsExportSection: 'Данные и приватность',
  settingsExportJsonBtn: 'Экспорт JSON',
  settingsExportCsvBtn: 'Экспорт CSV',
  settingsExportDoneToast: (fmt) => `Экспорт ${fmt.toUpperCase()} готов`,
  settingsExportErrorToast: 'Не удалось выгрузить данные',
  privacyPolicyLink: 'Политика конфиденциальности',
  deleteAccountBtn: 'Удалить аккаунт',
  deleteAccountSheetTitle: 'Удалить аккаунт?',
  deleteAccountSheetWarning:
    'Аккаунт, все доходы, долги, расходники, клиенты, токены, сессии и настройки будут удалены навсегда без возможности восстановления.',
  deleteAccountPasswordPlaceholder: 'Пароль для подтверждения',
  deleteAccountNoPasswordToggle: 'Вход через Telegram / Passkey (без пароля)',
  deleteAccountUsePasswordToggle: 'Подтвердить паролем',
  deleteAccountConfirmSessionLabel: 'Понимаю, что все данные удалятся навсегда',
  deleteAccountSubmitBtn: 'Удалить аккаунт навсегда',
  deleteAccountDoneToast: 'Аккаунт и все данные удалены',
  deleteAccountConfirmRequired: 'Введите пароль или подтвердите удаление текущей сессией',
  deleteAccountWebLink: 'Удаление через браузер (/delete-account)',
  tgBotLoginTitle: (bot) => `Подтвердите вход в @${bot}`,
  tgBotLinkTitle: (bot) => `Подтвердите привязку в @${bot}`,
  tgBotNativeHint: 'Откроется Telegram или AyuGram. Нажмите "Да, войти в IncomeCheck" и вернитесь сюда.',
  tgBotWebQrHint: 'Наведите камеру телефона или откройте бота на этом устройстве и нажмите подтверждение.',
  tgBotStartingStatus: 'Создаем защищенный запрос...',
  tgBotWaitingStatus: 'Ожидаем подтверждение в боте...',
  tgBotConfirmedStatus: 'Подтверждено! Входим в аккаунт...',
  tgBotCancelledStatus: 'Запрос отклонен в Telegram.',
  tgBotExpiredStatus: 'Срок действия запроса истек.',
  tgBotErrorGeneric: 'Не удалось завершить вход через Telegram.',
  tgBotOpenDesktopBtn: 'Открыть в Telegram',
  tgBotOpenAgainBtn: 'Открыть Telegram еще раз',
  desktopSelectClientHint: 'Выберите клиента слева, чтобы увидеть контакты, долги и историю чеков.',
  desktopSelectEntryHint: 'Выберите поступление слева, чтобы посмотреть детали или отредактировать запись.',
  desktopEntryDetailsTitle: 'Детали поступления',
  auraPaletteLabel: 'Палитра',
  auraPaletteMulti: 'Aura Multi',
  auraPaletteMultiSub: 'Veri Spectrum',
  auraPaletteClassic: 'Aura Classic',
  auraPaletteClassicSub: 'Сирень + Персик',
  auraPaletteMono: 'Один цвет',
  auraPaletteMonoSub: 'Акцент + Волны',
  monoAccentLabel: 'Оттенок',
  monoAccentRose: 'Розовый',
  monoAccentGreen: 'Зеленый',
  monoAccentCobalt: 'Кобальт',
  monoAccentPeach: 'Персик',
  whenExpectPaymentLabel: 'Когда ждем оплату',
  senderSearchPlaceholder: 'Поиск или новое имя...',
  clientAutoCreateHint: (name) => `Создастся "${name}"`,
  clientAutoCreatedToast: 'Добавлен новый контакт',
  stepDecreaseAria: 'Уменьшить сумму',
  stepIncreaseAria: 'Увеличить сумму',
  partialToggleLabel: 'Частичная оплата',
  partialRemainingText: (amountText) => `Останется: ${amountText}`,
  partialFullCloseText: 'Долг закроется полностью',
  partialAmountAria: 'Сумма частичной оплаты',
  editClientNameAria: 'Изменить имя клиента',
  editEntryDateAria: 'Изменить дату',
  entryMoreOptionsAria: 'Действия с записью',
  entryFallbackTitle: 'Оплата',
  clientRemindSharedToast: 'Напоминание отправлено',
  clientsOfflineHint: 'Офлайн: создание и правка клиентов доступны при подключении к сети',
  clientsOfflineEntriesNote: 'Офлайн: показаны чеки за выбранный месяц',
  clientsTagsLabel: 'Теги',
  clientsTagsPlaceholder: 'Новый тег (Enter)...',
  clientsTagAddAria: 'Добавить тег',
  clientsTagRemoveAria: (tag) => `Удалить тег ${tag}`,
  clientsAllTagsChip: 'Все',
  expensesEmptyStateTitle: 'Расходников пока нет',
  expensesEmptyStateHint: 'Добавьте подписки, сервер или интернет - чистый остаток посчитается сам',
  expenseDeleteConfirmBtn: 'Удалить?',
  historyDeleteConfirmBtn: 'Удалить?',
  settingsExportCopiedToast: (fmt) => `Экспорт ${fmt.toUpperCase()} скопирован в буфер`,
  settingsAiImportPrompt:
    'Помоги сверить мои операции из банковской выписки (Сбер, Т-Банк, Альфа, ВТБ, Ozon и др.) с IncomeCheck строго по протоколу Proposal -> Confirm + Undo (см. IMPORT_WITH_AI.md). Не спрашивай логины, пароли, СМС-коды и номера карт. Сначала переведи операции в JSON/CSV (date, amount, direction, title, subtitle, message, phone, telegram), запусти reconcile-preview, покажи сводную таблицу и примени reconcile-apply только после моего подтверждения.',
  settingsLicenseLabel30d: 'Pro 30 дн.',
  settingsLicenseLabelLifetime: 'Pro навсегда',
  notifEntryTitle: 'IncomeCheck - Выплата',
  notifEntryBody: (label, amountText) => `Сегодня проверить: ${label} - ${amountText}`,
  notifExpenseTitle: 'IncomeCheck - Расходники',
  notifExpenseBody: (name, amountText, day) => `${name} - ${amountText} (${day}-е число)`,
  errorSaveGeneric: 'Не удалось сохранить',
  errorDeleteGeneric: 'Не удалось удалить',
  errorReopenGeneric: 'Не удалось перенести в ожидание',
  errorClientSaveGeneric: 'Не удалось сохранить клиента',
  errorActionGeneric: 'Не удалось выполнить действие',
  errorAuthLoginGeneric: 'Ошибка входа',
  errorAuthRegisterGeneric: 'Ошибка регистрации',
  errorPasskeyGeneric: 'Не удалось выполнить вход по Passkey',
  errorTelegramUnlinkGeneric: 'Не удалось отвязать Telegram',
  errorTelegramNotifGeneric: 'Ошибка обновления уведомлений',
  errorPinSaveGeneric: 'Ошибка сохранения PIN',
  errorDeleteAccountGeneric: 'Ошибка удаления аккаунта',
  errorLicenseRedeemGeneric: 'Не удалось активировать ключ',
  errorLicenseCreateGeneric: 'Ошибка создания ключа'
};

const RU_EN_DICT: CopyDictionary = {
  ...RU_BASE,
  expensesTitle: 'EXPENSES',
  waitingTitle: 'WAITING FOR PAYMENT',
  addIncomeCta: 'Income'
};

const EN_DICT: CopyDictionary = {
  locale: 'en-US',
  months: EN_MONTHS,
  monthsShort: EN_MONTHS_SHORT,
  monthsGrid: EN_MONTHS_SHORT,
  weekdaysShort: EN_WEEKDAYS_SHORT,
  chipToday: 'Today',
  datePickerTitle: 'Pick date',
  prevYearAria: 'Previous year',
  nextYearAria: 'Next year',
  expectedMorePrefix: 'Expected',
  allPaidUp: 'No pending payouts',
  expensesTitle: 'Expenses',
  netAfterExpensesPrefix: 'Net:',
  afterExpensesLabel: 'After expenses:',
  expensesEmptySubtitle: 'No bills yet',
  expensesAllPaidSubtitle: 'All paid',
  waitingTitle: 'Waiting for payment',
  waitingOpenSheetAria: 'Open waiting for payment list',
  waitingSheetAddDebt: 'Add debt',
  waitingSearchPlaceholder: 'Search by client, amount...',
  waitingSearchEmpty: 'No matching debts',
  waitingOverdueEmpty: 'No overdue debts',
  waitingFilterAll: 'All',
  waitingFilterOverdue: 'Overdue',
  waitingFilterByDate: 'By date',
  recordsCount: (n) => (n === 1 ? '1 item' : `${n} items`),
  markReceived: 'Received',
  partialAction: 'Partial payment',
  waitingEmpty: 'All payouts settled',
  waitingEmptyHint: 'Pending shifts and personal debts appear here across all months',
  sincePrefix: 'since',
  expectedByPrefix: 'by',
  dueTodayLabel: 'check today',
  duePassedLabel: 'time to check',
  navHome: 'Home',
  navHistory: 'History',
  navClients: 'Clients',
  navCalendar: 'Calendar',
  navSettings: 'Settings',
  addIncomeCta: 'Income',
  historyTitle: 'Monthly history',
  historyEmpty: 'No received income in this month yet',
  historySearchPlaceholder: 'Search by amount, person...',
  historySearchClearAria: 'Clear search',
  historySearchEmpty: 'No matching entries',
  historyFilteredCount: (shown, total) => `${shown} of ${total}`,
  settingsTitle: 'Settings',
  settingsSectionAppearance: 'Appearance',
  settingsSectionNotifications: 'Notifications & Haptics',
  settingsSectionAccount: 'Account & Security',
  settingsSectionData: 'Data & System',
  themeLabel: 'Theme',
  themeAura: 'Aura Dark',
  themeWhite: 'Light',
  themeSwiss: 'Warm Swiss',
  cornersLabel: 'Corner style',
  cornersSquircle: 'iOS Squircle',
  cornersRound: 'Round',
  currencyLabel: 'Currency',
  languageLabel: 'Language',
  langAuto: 'Auto',
  langRu: 'RU',
  langEn: 'EN',
  langRuEn: 'RU + EN',
  expensesSheetTitle: 'Expenses & subscriptions',
  expensesPaidCount: (paid, total) => `${paid} of ${total} paid`,
  billingDayLabel: (day) => `Day ${day}`,
  expenseAddToggle: 'Add expense',
  expenseKindOneTime: 'One-time',
  expenseKindRecurring: 'Monthly',
  expenseNameLabel: 'Name',
  expenseNamePlaceholder: 'Internet, hosting, subscription',
  expenseOneTimeNamePlaceholder: 'Fuel, shift lunch, supplies...',
  expenseAmountLabel: (symbol) => `Amount, ${symbol}`,
  expenseDayLabel: 'Billing day',
  expenseDateLabel: 'Expense date',
  expenseOneTimeBadge: 'One-time',
  expensesGroupOneTime: 'One-time this month',
  expensesGroupRecurring: 'Monthly',
  expenseAddSubmit: 'Add',
  expenseEditAria: (name) => `Edit expense ${name}`,
  expenseEditSubmit: 'Save',
  expenseUpdatedToast: (name) => `Expense "${name}" updated`,
  expenseDeleteAria: (name) => `Delete expense ${name}`,
  expenseDeletedToast: (name) => `Expense "${name}" removed`,
  expenseAddedToast: (name) => `Expense "${name}" added`,
  calendarTitle: 'Select month',
  backToCurrentMonth: 'Current month',
  addTitle: 'New entry',
  statusPending: 'Pending',
  statusReceived: 'Received',
  modeAmount: 'Amount',
  modeHourly: 'Hourly',
  amountLabel: 'Amount',
  amountPlaceholder: '0',
  hoursLabel: 'Hours',
  rateLabel: (symbol) => `Rate, ${symbol}/h`,
  sourceLabel: 'Source',
  sourcePresets: ['Salary', 'Side gig', 'Debt', 'Other'] as const,
  sourceOtherLabel: 'Other',
  customSourcePlaceholder: 'Custom source (Freelance, Bonus...)',
  quickAddMoreDetails: 'More details',
  quickAddLessDetails: 'Hide details',
  quickAddAmountAria: (symbol) => `Amount (${symbol})`,
  senderLabel: 'Sender',
  senderPlaceholder: 'Person or company',
  dateLabel: 'Entry date',
  receivedDateLabel: 'Received date',
  expectedDateLabel: 'Expected by',
  chipNoDueDate: 'No deadline',
  chipTomorrow: 'Tomorrow',
  chipFriday: 'Friday',
  chipWeekEnd: 'Weekend',
  chipPickDate: 'Pick date',
  noteLabel: 'Note',
  notePlaceholder: 'Short note',
  saveEntry: 'Save entry',
  undoLabel: 'Undo',
  receivedToast: (source, amountText) => `${source}: ${amountText} recorded`,
  addedToast: (source, amountText) => `${source}: ${amountText} saved`,
  partialTitle: 'Partial payment',
  partialHeaderPrefix: 'Payment',
  partialRemaining: 'Remaining',
  partialFullChip: 'Full balance',
  partialConfirm: 'Apply',
  entryTabPay: 'Payment',
  entryTabEdit: 'Edit',
  entryEditTitle: 'Entry',
  entryPaidProgress: (paidText, totalText) => `Paid ${paidText} of ${totalText}`,
  entryRemainingOf: (totalText) => `of ${totalText}`,
  entrySaveChanges: 'Save',
  entryDeleteBtn: 'Delete',
  entryReopenBtn: 'Back to pending',
  entryUpdatedToast: 'Entry updated',
  entryDeletedToast: (label) => `${label}: removed`,
  entryReopenedToast: (label) => `${label}: moved back to pending`,
  entryAmountBelowPaidError: (paidText) => `Amount must exceed ${paidText} already paid`,
  historyEditHintAria: (source) => `Open entry ${source}`,
  closeLabel: 'Close',
  prevMonthAria: 'Previous month',
  nextMonthAria: 'Next month',
  openCalendarAria: 'Open month picker',
  openSettingsAria: 'Open settings',
  loadError: 'Could not reach the API server.',
  retryLabel: 'Retry',
  authSubtitle: 'Income and payout tracker',
  authOwnerSetupTitle: 'Owner setup',
  authRegisterTitle: 'Create account',
  authLoginTitle: 'Sign in',
  authTabLogin: 'Sign in',
  authTabRegister: 'Create account',
  authUsernameLabel: 'Username',
  authUsernamePlaceholder: 'Username',
  authPasswordLabel: 'Password',
  authPasswordPlaceholder: 'Password (8+ characters)',
  authPasswordLoginPlaceholder: 'Password',
  authInviteLabel: 'Invite code',
  authInvitePlaceholder: 'Invite code',
  authHaveInviteLink: 'Have an invite code?',
  authPasswordManagerHint: 'Works with Samsung Pass, Google, Apple & Bitwarden',
  authErrorUsernameRequired: 'Enter username',
  authErrorUsernameInvalid: 'Username: 3-32 chars (letters, digits, ., _, -)',
  authErrorPasswordRequired: 'Enter password',
  authErrorPasswordShort: 'Password must be 8+ characters',
  authErrorInviteRequired: 'Enter invite code',
  authLoginSubmit: 'Sign in',
  authRegisterSubmit: 'Create account',
  authOwnerSubmit: 'Create account',
  authPasskeyButton: 'Sign in with Passkey / Biometrics',
  authClosedHint: 'New registrations are currently disabled.',
  authSwitchToLoginPrefix: 'Already have an account?',
  authSwitchToLoginAction: 'Sign in',
  authSwitchToRegisterPrefix: 'No account yet?',
  authSwitchToRegisterAction: 'Create account',
  validationAmountPositive: 'Enter an amount above 0',
  validationExpenseFields: 'Fill in name, amount, and day (1-31)',
  validationExpenseOneTimeFields: 'Fill in name, amount, and date',
  validationPinFourDigits: 'Enter exactly 4 digits',
  settingsHapticsLabel: 'Haptics',
  hapticsOff: 'Off',
  hapticsSoft: 'Soft',
  hapticsStrong: 'Strong',
  settingsNotificationsTitle: 'Notifications',
  notifChannelLabel: 'Reminder channel',
  notifChannelApp: 'App',
  notifChannelTelegram: 'Telegram',
  notifChannelBoth: 'Both',
  notifChannelOff: 'Off',
  notifTimeLabel: 'Reminder time',
  notifDebtorsLabel: 'Debtors & payouts',
  notifExpensesLabel: 'Expense due dates',
  notifTestButton: 'Test notification',
  notifTestTitle: 'IncomeCheck - Test',
  notifTestBody: 'Payout and expense reminders are active',
  notifTestScheduledToast: 'Test notification sent',
  notifTestWebPreviewToast: 'Notification preview (system push arrives in APK)',
  notifPermissionDeniedToast: 'System notification permission denied',
  notifPermissionDeniedHint: 'Allow notifications in Android system settings',
  notifTelegramBotPendingHint: 'Telegram bot is not connected on the server yet',
  notifTelegramNotLinkedHint: 'Link Telegram above to receive bot reminders',
  pinEnterTitle: 'Enter PIN',
  pinSetupTitle: 'Choose a 4-digit PIN',
  pinConfirmTitle: 'Confirm 4-digit PIN',
  pinWrongError: 'Incorrect PIN',
  pinMismatchError: 'PINs did not match, try again',
  pinLockoutError: (seconds) => `Too many attempts. Wait ${seconds}s.`,
  pinUnlockPasskey: 'Unlock with Passkey',
  pinLogoutButton: 'Sign out',
  pinBackspaceAria: 'Delete digit',
  settingsAccountSection: 'Account',
  settingsOwnerBadge: 'Owner',
  settingsUserBadge: 'Member',
  settingsLockNow: 'Lock now',
  settingsLogout: 'Sign out',
  settingsLogoutOfflineWarn: (count) =>
    `You have ${count} unsent offline changes. Signing out will discard them on this device.`,
  settingsLogoutConfirm: 'Sign out anyway',
  settingsCancel: 'Cancel',
  settingsSecuritySection: 'Security & Sign-in',
  settingsPinLabel: 'Local 4-digit PIN',
  settingsPinOn: 'Enabled on this device',
  settingsPinOff: 'Off',
  settingsPinEnable: 'Enable PIN',
  settingsPinChange: 'Change PIN',
  settingsPinDisable: 'Disable',
  settingsPinSave: 'Save PIN',
  settingsPinSavedToast: 'Local PIN saved',
  settingsPinDisabledToast: 'Local PIN disabled',
  settingsPasskeysTitle: 'Passkey / Biometrics',
  settingsPasskeyAdd: 'Add this device',
  settingsPasskeyEmpty: 'No passkeys linked yet',
  settingsPasskeyAddedToast: 'Passkey linked',
  settingsPasskeyDeletedToast: 'Passkey removed',
  settingsInvitesTitle: 'Invite people',
  settingsInviteLabelPlaceholder: 'Label (e.g. Friend)',
  settingsInviteCreate: 'Create invite',
  settingsInviteCopyLink: 'Copy invite link',
  settingsInviteCopied: 'Copied',
  settingsInviteEmpty: 'No active invites yet',
  settingsInviteUses: (used, max) => `Used ${used} of ${max}`,
  settingsTokensTitle: 'CLI / AI API Key',
  settingsTokenLabelPlaceholder: 'Key label (Desktop CLI)',
  settingsTokenCreate: 'Generate key',
  settingsTokenOnceHint: 'Copy this key now - it will not be shown again.',
  settingsTokenCopy: 'Copy key',
  settingsTokenEmpty: 'No active API keys',
  offlineBadge: 'Offline',
  offlinePendingCount: (n) => `${n} unsent`,
  offlineSyncing: 'Syncing...',
  offlineSyncNow: 'Sync now',
  offlineSavedLocallyToast: 'Saved locally, will sync when online',
  offlineSyncedToast: (n) => (n === 1 ? 'Synced 1 offline change' : `Synced ${n} offline changes`),
  authTelegramButton: 'Sign in with Telegram',
  authTelegramUnavailableToast: 'Telegram bot is not configured yet',
  settingsTelegramTitle: 'Telegram',
  settingsTelegramUnlinked: 'Not linked',
  settingsTelegramBotPending: 'Bot is not connected yet',
  settingsTelegramLink: 'Link Telegram',
  settingsTelegramUnlink: 'Unlink',
  settingsTelegramNotifications: 'Telegram reminders (soon)',
  settingsTelegramLinkedToast: 'Telegram linked',
  settingsTelegramUnlinkedToast: 'Telegram unlinked',
  settingsTelegramNotifOnToast: 'Telegram reminders enabled',
  settingsTelegramNotifOffToast: 'Telegram reminders paused',
  toastDismissAria: 'Dismiss notification',
  clientsSectionTitle: 'Clients',
  clientsAddBtn: 'Add',
  clientsPickFromBookBtn: 'From contacts',
  clientsNamePlaceholder: 'Name or company',
  clientsPhonePlaceholder: 'Phone (+1 555 010-0000)',
  clientsTelegramPlaceholder: 'Telegram (@username)',
  clientsNotePlaceholder: 'Short note',
  clientsSaveBtn: 'Save client',
  clientsEmptyHint: 'Save client contacts for 1-tap calls and polite reminders',
  clientsQuickNewChip: 'New client',
  clientsLinkedLabel: 'Client',
  clientsUnlinkChip: 'No client',
  clientsSavedToast: (name) => `Client "${name}" saved`,
  clientsDeletedToast: (name) => `Client "${name}" deleted`,
  clientsNameRequiredError: 'Enter client name',
  clientCallAction: 'Call',
  clientTelegramAction: 'Telegram',
  clientRemindAction: 'Remind',
  clientRemindCopiedToast: 'Reminder message copied',
  clientRemindTemplate: (name, amountText) =>
    name
      ? `Hi ${name}! Friendly reminder about the ${amountText} payment whenever convenient today.`
      : `Hi! Friendly reminder about the ${amountText} payment whenever convenient today.`,
  contactDisclaimerTitle: 'Pick a contact',
  contactDisclaimerText:
    'Access is only needed to pick one client name and phone number; your address book is never uploaded to the server.',
  contactDisclaimerAndroidNote:
    'Android will open the system single-contact picker without granting broad contacts access.',
  contactDisclaimerWebNote:
    'In the browser, enter client details manually - phone and Telegram stay private in your account.',
  contactDisclaimerConfirmBtn: 'Choose contact',
  contactDisclaimerManualBtn: 'Enter manually',
  contactPickedToast: (name) => `Loaded contact "${name}"`,
  settingsAiImportTitle: 'Import from bank with AI',
  settingsAiImportSubtitle:
    'Works with any bank statement (CSV/TSV/JSON or open tab) using Proposal / Confirm / Undo. Never share logins, passwords, or SMS codes in chat.',
  settingsAiImportCopyPrompt: 'Copy AI import prompt',
  settingsAiImportPromptCopied: 'AI import prompt copied',
  settingsPlanOwner: 'Owner',
  settingsPlanPro: 'Pro',
  settingsPlanProBeta: 'Pro (Beta)',
  settingsPlanSelfHosted: 'Self-hosted',
  settingsPlanFree: 'Free',
  settingsLicenseRedeemTitle: 'Activate Pro key',
  settingsLicensePlaceholder: 'XXXX-XXXX-XXXX',
  settingsLicenseRedeemBtn: 'Activate',
  settingsLicenseRedeemedToast: 'Pro access activated',
  settingsLicenseOwnerTitle: 'Pro license keys (gifts & testers)',
  settingsLicenseCreate30d: 'Pro 30d',
  settingsLicenseCreateLifetime: 'Pro lifetime',
  settingsLicenseCreatedToast: 'Pro license key created',
  settingsLicenseCopyCode: 'Copy key',
  settingsLicenseEmpty: 'No active license keys yet',
  settingsTelemetryTitle: 'Privacy & metrics',
  settingsTelemetryLabel: 'Anonymous usage counters',
  settingsTelemetryHint: 'Only app versions and event counts - zero IP, amounts, or names',
  settingsOwnerMetricsTitle: 'Owner metrics',
  settingsOwnerMetricsUsers: 'Accounts',
  settingsOwnerMetricsPro: 'Pro',
  settingsOwnerMetricsToday: 'Today',
  settingsOwnerMetrics7d: 'Last 7d',
  updateAvailableLabel: (version) => `Version v${version.replace(/^v/i, '')} available`,
  updateSheetTitle: (version) => `Version v${version.replace(/^v/i, '')} available`,
  updateSheetSubtitle: 'The new release installs right over your current app without losing data.',
  updateSheetNotesLabel: 'Release notes',
  updateInstallBtn: 'Download & install',
  updateLaterBtn: 'Later',
  updateDownloadBtn: 'Download APK',
  updateCheckBtn: 'Check for updates',
  updateUpToDateToast: 'You are on the latest version',
  clientsCountText: (n) => (n === 1 ? '1 client' : `${n} clients`),
  clientsSearchPlaceholder: 'Search by name, phone, Telegram...',
  clientsSearchEmpty: 'No matching clients',
  clientsNewBtn: 'Client',
  clientsExpectedPrefix: 'Pending:',
  clientsNoActiveDebt: 'No open balance',
  clientsOpenAction: 'Open',
  clientsAddDebtCta: 'Add debt / invoice',
  clientsActiveDebtsTitle: 'Waiting for payment',
  clientsPaidHistoryTitle: 'Paid history',
  clientsNoEntriesHint: 'No entries for this client yet',
  clientsEditTitle: 'Edit client',
  clientsNewTitle: 'New client',
  clientsDeleteConfirmTitle: 'Delete client?',
  clientsDeleteConfirmHint: 'Existing income and debt records remain in your history; only the client card link is removed.',
  clientsDeleteBtn: 'Delete client',
  clientsRemindCheckinTemplate: (name) =>
    `Hi ${name}! Friendly reminder about our payment whenever convenient today.`,
  quickAddStatusReceivedAlt: 'Already paid',
  settingsExportSection: 'Data & privacy',
  settingsExportJsonBtn: 'Export JSON',
  settingsExportCsvBtn: 'Export CSV',
  settingsExportDoneToast: (fmt) => `${fmt.toUpperCase()} export ready`,
  settingsExportErrorToast: 'Failed to export data',
  privacyPolicyLink: 'Privacy Policy',
  deleteAccountBtn: 'Delete account',
  deleteAccountSheetTitle: 'Delete account?',
  deleteAccountSheetWarning:
    'Your account, income records, debts, expenses, clients, tokens, sessions, and settings will be permanently erased with no recovery.',
  deleteAccountPasswordPlaceholder: 'Confirm with password',
  deleteAccountNoPasswordToggle: 'Signed in with Telegram / Passkey',
  deleteAccountUsePasswordToggle: 'Confirm with password',
  deleteAccountConfirmSessionLabel: 'I understand all data will be permanently deleted',
  deleteAccountSubmitBtn: 'Delete account forever',
  deleteAccountDoneToast: 'Account and all data deleted',
  deleteAccountConfirmRequired: 'Enter your password or confirm with your active session',
  deleteAccountWebLink: 'Web deletion page (/delete-account)',
  tgBotLoginTitle: (bot) => `Confirm sign-in in @${bot}`,
  tgBotLinkTitle: (bot) => `Confirm linking in @${bot}`,
  tgBotNativeHint: 'Telegram or AyuGram will open. Tap "Yes, sign in to IncomeCheck" and return here.',
  tgBotWebQrHint: 'Scan this QR code with your phone or open the bot on this device and confirm.',
  tgBotStartingStatus: 'Creating secure request...',
  tgBotWaitingStatus: 'Waiting for confirmation in Telegram...',
  tgBotConfirmedStatus: 'Confirmed! Signing you in...',
  tgBotCancelledStatus: 'Request was declined in Telegram.',
  tgBotExpiredStatus: 'Sign-in request expired.',
  tgBotErrorGeneric: 'Failed to complete Telegram sign-in.',
  tgBotOpenDesktopBtn: 'Open in Telegram',
  tgBotOpenAgainBtn: 'Open Telegram again',
  desktopSelectClientHint: 'Select a client on the left to view contacts, pending debts, and paid history.',
  desktopSelectEntryHint: 'Select an entry on the left to inspect details or edit the record.',
  desktopEntryDetailsTitle: 'Receipt details',
  auraPaletteLabel: 'Palette',
  auraPaletteMulti: 'Aura Multi',
  auraPaletteMultiSub: 'Veri Spectrum',
  auraPaletteClassic: 'Aura Classic',
  auraPaletteClassicSub: 'Lilac + Peach',
  auraPaletteMono: 'Mono Accent',
  auraPaletteMonoSub: 'Color + Waves',
  monoAccentLabel: 'Accent color',
  monoAccentRose: 'Rose',
  monoAccentGreen: 'Green',
  monoAccentCobalt: 'Cobalt',
  monoAccentPeach: 'Peach',
  whenExpectPaymentLabel: 'When to expect payment',
  senderSearchPlaceholder: 'Search or new name...',
  clientAutoCreateHint: (name) => `Will add "${name}"`,
  clientAutoCreatedToast: 'New contact added',
  stepDecreaseAria: 'Decrease amount',
  stepIncreaseAria: 'Increase amount',
  partialToggleLabel: 'Partial payment',
  partialRemainingText: (amountText) => `Remaining: ${amountText}`,
  partialFullCloseText: 'Debt will be settled in full',
  partialAmountAria: 'Partial payment amount',
  editClientNameAria: 'Edit client name',
  editEntryDateAria: 'Edit date',
  entryMoreOptionsAria: 'Entry actions',
  entryFallbackTitle: 'Payment',
  clientRemindSharedToast: 'Reminder sent',
  clientsOfflineHint: 'Offline: creating and editing clients requires a connection',
  clientsOfflineEntriesNote: 'Offline: showing entries for the selected month',
  clientsTagsLabel: 'Tags',
  clientsTagsPlaceholder: 'New tag (Enter)...',
  clientsTagAddAria: 'Add tag',
  clientsTagRemoveAria: (tag) => `Remove tag ${tag}`,
  clientsAllTagsChip: 'All',
  expensesEmptyStateTitle: 'No recurring expenses yet',
  expensesEmptyStateHint: 'Add subscriptions or monthly bills to track your net balance',
  expenseDeleteConfirmBtn: 'Delete?',
  historyDeleteConfirmBtn: 'Delete?',
  settingsExportCopiedToast: (fmt) => `${fmt.toUpperCase()} export copied to clipboard`,
  settingsAiImportPrompt:
    'Help me reconcile my bank statement operations (CSV/JSON or open tab) with IncomeCheck strictly following the Proposal -> Confirm + Undo protocol (see IMPORT_WITH_AI.md). Never ask for logins, passwords, SMS codes, or card numbers. First convert operations to JSON/CSV (date, amount, direction, title, subtitle, message, phone, telegram), run reconcile-preview, show the summary table, and only run reconcile-apply after my confirmation.',
  settingsLicenseLabel30d: 'Pro 30d',
  settingsLicenseLabelLifetime: 'Pro lifetime',
  notifEntryTitle: 'IncomeCheck - Payout',
  notifEntryBody: (label, amountText) => `Check today: ${label} - ${amountText}`,
  notifExpenseTitle: 'IncomeCheck - Expenses',
  notifExpenseBody: (name, amountText, day) => `${name} - ${amountText} (day ${day})`,
  errorSaveGeneric: 'Failed to save',
  errorDeleteGeneric: 'Failed to delete',
  errorReopenGeneric: 'Failed to move back to pending',
  errorClientSaveGeneric: 'Failed to save client',
  errorActionGeneric: 'Action failed',
  errorAuthLoginGeneric: 'Sign-in failed',
  errorAuthRegisterGeneric: 'Registration failed',
  errorPasskeyGeneric: 'Passkey sign-in failed',
  errorTelegramUnlinkGeneric: 'Failed to unlink Telegram',
  errorTelegramNotifGeneric: 'Failed to update notifications',
  errorPinSaveGeneric: 'Failed to save PIN',
  errorDeleteAccountGeneric: 'Failed to delete account',
  errorLicenseRedeemGeneric: 'Failed to activate key',
  errorLicenseCreateGeneric: 'Failed to create key'
};

export const DICTIONARIES: Record<ResolvedLangMode, CopyDictionary> = {
  'ru-en': RU_EN_DICT,
  ru: RU_BASE,
  en: EN_DICT
};
