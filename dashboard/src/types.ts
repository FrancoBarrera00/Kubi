export type BotState = 'idle' | 'thinking' | 'working' | 'waiting_approval' | 'done';

export type BotShape =
  | 'circle'
  | 'squircle'
  | 'triangle'
  | 'cloud'
  | 'drop'
  | 'hexagon';

export type BotAccessory = 'none' | 'glasses' | 'cap' | 'badge';

export type ToyBodyType =
  | 'organicCube'
  | 'retroRobot'
  | 'bentoFolder'
  | 'owlCapsule'
  | 'miniCrt'
  | 'kuboAstro'
  | 'kuboBoom';

export type ToyFaceStyle =
  | 'minimalDots'
  | 'sparkleBlush'
  | 'ledVisor'
  | 'owlAnalytical'
  | 'chillRelaxed'
  | 'scannerMonocle'
  | 'happyArcs'
  | 'curiousBento';

export type ToyHeadAccessory =
  | 'none'
  | 'streetCap'
  | 'chunkyHeadphones'
  | 'miniCrown'
  | 'beanieHat'
  | 'retroAntenna'
  | 'leafSprout';

export interface BotToolPermissions {
  googleSearch?: boolean;
  imageGeneration?: boolean;
  officeDocuments?: boolean;
  localPc?: boolean;
  webAndYoutube?: boolean;
  disabledConnectors?: string[];
}

export interface BotStatus {
  state: BotState;
  currentTask: string;
  progress: number;
  color: string;
  shape: BotShape;
  accessory: BotAccessory;
  bodyType?: ToyBodyType;
  faceStyle?: ToyFaceStyle;
  headAccessory?: ToyHeadAccessory;
  updatedAt: string | null;
}

export interface WorkspaceFile {
  name: string;
  updatedAt: string;
}

export interface BotInfo {
  slug: string;
  name: string;
  role: string;
  /** Subtítulo corto (2-4 palabras) para la píldora 3D y cabecera */
  shortRole?: string;
  /** Rol editable (sin el prefijo "Sos X, especialista dedicado a:") */
  editableRole?: string;
  personality?: string;
  /** Bot base del template público (no se puede eliminar desde la UI) */
  isBase?: boolean;
  skills: string[];
  memoria: string;
  avatarUrl: string | null;
  workspaceFiles: WorkspaceFile[];
  toolPermissions?: BotToolPermissions;
  status: BotStatus;
}

export type PipelineEventType = 'message' | 'file_transfer' | 'file_ready';

export interface PipelineEvent {
  id: string;
  type: PipelineEventType;
  from: string;
  to: string;
  text: string;
  fileName?: string;
  filePath?: string;
  summary?: string;
  timestamp: string;
}

export interface ReadyFile {
  botSlug: string;
  botName: string;
  fileName: string;
  relativePath: string;
  extension: string;
  summary?: string;
  updatedAt: string;
}

export interface ChatAttachment {
  botSlug: string;
  fileName: string;
  downloadUrl: string;
  relativePath: string;
  summary?: string;
  mimeType?: string;
  imageEngine?: 'nano-banana' | 'fallback';
  imageEngineLabel?: string;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  preview: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatCitation {
  title: string;
  url: string;
}

export interface SuggestedConnectorRef {
  id: string;
  name: string;
}

export interface PendingActionCardData {
  actionId: string;
  botSlug: string;
  toolName: string;
  connectorId?: string;
  connectorName: string;
  title: string;
  summaryLines: string[];
  safetyNote?: string;
  status: 'pending' | 'executed' | 'cancelled' | 'failed' | 'superseded';
  createdAt: string;
  resolvedAt?: string;
  resultSummary?: string;
  resultUrl?: string;
}

export interface PublicConnectorStatus {
  id: string;
  name: string;
  badge: string;
  description: string;
  isCustom: boolean;
  enabled: boolean;
  connected: boolean;
  mode: 'oauth' | 'easy' | 'mcp';
  supportsMcpOverride: boolean;
  defaultMcpUrl?: string;
  defaultMcpStdioHint?: string;
  stepsCriollo: string[];
  hasAppsScriptTemplate?: boolean;
  hasApiToken: boolean;
  maskedApiToken?: string;
  hasWebAppUrl: boolean;
  maskedWebAppUrl?: string;
  sharedSecretPreview?: string;
  googleOAuth?: {
    hasClientId: boolean;
    maskedClientId?: string;
    hasClientSecret: boolean;
    fromEnv: boolean;
    connectedEmail?: string;
    hasTokens: boolean;
  };
  localPath?: string;
  mcp?: {
    transport: 'stdio' | 'http';
    url?: string;
    hasBearerToken: boolean;
    maskedBearerToken?: string;
    command?: string;
    args?: string[];
    envKeys?: string[];
    headerKeys?: string[];
  };
  updatedAt?: string;
}

export interface UserUploadMeta {
  fileName: string;
  mimeType: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  botSlug?: string;
  botName?: string;
  modelUsed?: string;
  routingMode?: 'saver' | 'escalated' | 'fixed';
  text: string;
  attachments?: ChatAttachment[];
  uploads?: UserUploadMeta[];
  toolsUsed?: string[];
  citations?: ChatCitation[];
  pendingAction?: PendingActionCardData;
  suggestedConnector?: SuggestedConnectorRef;
  timestamp: string;
}

export interface TeamConfig {
  id: string;
  name: string;
  memberSlugs: string[];
  routingRule?: string;
  isDefault?: boolean;
  createdAt: string;
}

export interface BotsApiResponse {
  bots: BotInfo[];
  events: PipelineEvent[];
  readyFiles: ReadyFile[];
  timestamp: string;
}

export const STATE_META: Record<
  BotState,
  { label: string; dot: string; badgeBg: string; badgeText: string }
> = {
  idle: {
    label: 'En reposo',
    dot: '#64748B',
    badgeBg: 'rgba(100, 116, 139, 0.16)',
    badgeText: '#CBD5E1',
  },
  thinking: {
    label: 'Pensando',
    dot: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.16)',
    badgeText: '#7DD3FC',
  },
  working: {
    label: 'Trabajando',
    dot: '#8B5CF6',
    badgeBg: 'rgba(139, 92, 246, 0.18)',
    badgeText: '#DDD6FE',
  },
  waiting_approval: {
    label: 'Esperando confirmación',
    dot: '#F59E0B',
    badgeBg: 'rgba(245, 158, 11, 0.2)',
    badgeText: '#FCD34D',
  },
  done: {
    label: 'Listo',
    dot: '#10B981',
    badgeBg: 'rgba(16, 185, 129, 0.18)',
    badgeText: '#6EE7B7',
  },
};
