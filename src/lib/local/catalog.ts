import { DEFAULT_CONTEXT_TOKENS, USABLE_MODEL_MEMORY_GB, type RamTier } from './deviceTier';

/**
 * Curated on-device models. Weights are never bundled: they download post-install from
 * Hugging Face, pinned to a commit, and are verified against the SHA-256 below (the LFS oid).
 * Only data is downloaded — never code (Guideline 2.5.2).
 *
 * Every entry: GGUF, an architecture supported by the bundled llama.cpp (llama.rn 0.13), and
 * a license that permits commercial redistribution by users.
 */
export interface LocalModel {
  id: string;
  name: string;
  family: string;
  paramsB: number;
  quant: string;
  repo: string;
  /** Commit the file is pinned to, so a repo update can't change the bytes under a checksum. */
  revision: string;
  file: string;
  sizeBytes: number;
  sha256: string;
  license: string;
  licenseUrl: string;
  /** Plain-language "why this model" copy. */
  why: string;
  strengths: string[];
  /** Model supports a thinking mode that llama.cpp's chat parser can separate. */
  canThink: boolean;
}

const hf = (repo: string, revision: string, file: string) =>
  `https://huggingface.co/${repo}/resolve/${revision}/${encodeURIComponent(file)}`;

export const LOCAL_MODELS: LocalModel[] = [
  {
    id: 'lfm2.5-1.2b-q4km',
    name: 'LFM2.5 1.2B',
    family: 'Liquid LFM2.5',
    paramsB: 1.2,
    quant: 'Q4_K_M',
    repo: 'LiquidAI/LFM2.5-1.2B-Instruct-GGUF',
    revision: '8ed288026e23958ad9dfa92d53ed773a8eee7125',
    file: 'LFM2.5-1.2B-Instruct-Q4_K_M.gguf',
    sizeBytes: 730_895_168,
    sha256: 'b1b3de114215d9507409a662a501a631095a479a419584e8a2ded6304b19b4f5',
    license: 'LFM Open License v1.0',
    licenseUrl: 'https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct',
    why: 'The smallest and fastest option. Runs on any supported iPhone, including 4 GB models, and leaves room for other apps.',
    strengths: ['Quick replies', 'Summaries', 'Rewording'],
    canThink: false,
  },
  {
    id: 'qwen3.5-2b-q4km',
    name: 'Qwen3.5 2B',
    family: 'Qwen3.5',
    paramsB: 2,
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-2B-GGUF',
    revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae',
    file: 'Qwen3.5-2B-Q4_K_M.gguf',
    sizeBytes: 1_280_835_840,
    sha256: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3.5-2B',
    why: 'The best fit for 6 GB iPhones (14 series, 15, 15 Plus): noticeably smarter than 1B-class models while staying responsive.',
    strengths: ['Everyday Q&A', 'Multilingual', 'Light reasoning'],
    canThink: true,
  },
  {
    id: 'qwen3.5-4b-q4km',
    name: 'Qwen3.5 4B',
    family: 'Qwen3.5',
    paramsB: 4,
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-4B-GGUF',
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523',
    file: 'Qwen3.5-4B-Q4_K_M.gguf',
    sizeBytes: 2_740_937_888,
    sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3.5-4B',
    why: 'The default for 8 GB iPhones (15 Pro, 16 series, 17): the largest model that stays comfortable in memory there.',
    strengths: ['Writing', 'Reasoning', 'Coding help', 'Multilingual'],
    canThink: true,
  },
  {
    id: 'gemma-4-e2b-q4km',
    name: 'Gemma 4 E2B',
    family: 'Gemma 4',
    // "E2B" = 2B effective parameters; the file is larger because of per-layer embeddings.
    paramsB: 2,
    quant: 'Q4_K_M',
    repo: 'unsloth/gemma-4-E2B-it-GGUF',
    revision: '0314792d7f1f7e229411f620751375812bb9faf2',
    file: 'gemma-4-E2B-it-Q4_K_M.gguf',
    sizeBytes: 3_106_738_272,
    sha256: '740185b21d22ceb83a11c3aa62ad5842ef32c70f6096d756bbee85a1e4ec34b8',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/google/gemma-4-E2B-it',
    why: 'Google’s on-device-first design: an alternative to Qwen on 8 GB phones with a different writing style and strong instruction following.',
    strengths: ['Instruction following', 'Conversation', 'Multilingual'],
    canThink: false,
  },
  {
    id: 'qwen3.5-9b-q4km',
    name: 'Qwen3.5 9B',
    family: 'Qwen3.5',
    paramsB: 9,
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-9B-GGUF',
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5',
    file: 'Qwen3.5-9B-Q4_K_M.gguf',
    sizeBytes: 5_680_522_464,
    sha256: '03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3.5-9B',
    why: 'Needs a 12 GB device (iPhone Air, 17 Pro, 18 Pro). Close to cloud quality for many everyday tasks, fully offline.',
    strengths: ['Long answers', 'Reasoning', 'Coding', 'Analysis'],
    canThink: true,
  },
  {
    id: 'gemma-4-12b-qat-q4_0',
    name: 'Gemma 4 12B (QAT)',
    family: 'Gemma 4',
    paramsB: 12,
    quant: 'Q4_0 (QAT)',
    repo: 'google/gemma-4-12B-it-qat-q4_0-gguf',
    revision: '29d097773436b69ff9feafd636ab4cf873786537',
    file: 'gemma-4-12b-it-qat-q4_0.gguf',
    sizeBytes: 6_975_879_296,
    sha256: '93567e57a8fe10b23569b9d9ec38cd005deedf71e29477c421a4b83f418a538b',
    license: 'Apache-2.0',
    licenseUrl: 'https://huggingface.co/google/gemma-4-12B-it',
    why: 'For 16 GB iPads. Quantization-aware trained by Google, so 4-bit quality is close to the full model.',
    strengths: ['Best local quality', 'Long-form writing', 'Analysis'],
    canThink: false,
  },
];

export function modelDownloadUrl(m: LocalModel): string {
  return hf(m.repo, m.revision, m.file);
}

export function getLocalModel(id: string): LocalModel | undefined {
  return LOCAL_MODELS.find((m) => m.id === id);
}

export type FitStatus = 'great' | 'fits' | 'tight' | 'too-large';

export interface FitAssessment {
  status: FitStatus;
  /** Estimated resident memory at the tier's default context (GB). */
  estimatedGB: number;
  budgetGB: number;
  contextTokens: number;
  note: string;
}

const GB = 1024 ** 3;

/** Weights (+ ~8% for runtime buffers) + KV cache + fixed overhead. A heuristic, stated as one. */
export function estimateMemoryGB(model: LocalModel, contextTokens: number): number {
  const weights = (model.sizeBytes / GB) * 1.08;
  const kvPer8k = model.paramsB >= 8 ? 0.8 : model.paramsB >= 3 ? 0.5 : 0.3;
  const kv = (contextTokens / 8192) * kvPer8k;
  return weights + kv + 0.35;
}

export function assessFit(model: LocalModel, tier: RamTier, contextTokens = DEFAULT_CONTEXT_TOKENS[tier]): FitAssessment {
  const budgetGB = USABLE_MODEL_MEMORY_GB[tier];
  const estimatedGB = estimateMemoryGB(model, contextTokens);
  let status: FitStatus;
  let note: string;
  if (estimatedGB <= budgetGB * 0.8) {
    status = 'great';
    note = 'Runs comfortably on this device.';
  } else if (estimatedGB <= budgetGB) {
    status = 'fits';
    note = 'Fits in memory on this device.';
  } else if (estimatedGB <= budgetGB * 1.35) {
    status = 'tight';
    note = 'Possible but slow here, and iOS may close the app under memory pressure.';
  } else {
    status = 'too-large';
    note = 'Needs more memory than this device has.';
  }
  return { status, estimatedGB, budgetGB, contextTokens, note };
}

/** The largest model that comfortably fits — "bigger is better" within the safe envelope. */
export function recommendModel(tier: RamTier, catalog: LocalModel[] = LOCAL_MODELS): LocalModel | undefined {
  return catalog
    .filter((m) => {
      const s = assessFit(m, tier).status;
      return s === 'great' || s === 'fits';
    })
    .sort((a, b) => b.paramsB - a.paramsB || a.sizeBytes - b.sizeBytes)[0];
}
