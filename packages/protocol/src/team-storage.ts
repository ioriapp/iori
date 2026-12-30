/** null disables automatic deletion. */
export type TeamRetentionDays = 30 | 90 | null;

export type TeamStorageInfo = {
  location: string;
  totalBytes: number;
  totalFiles: number;
  reclaimableBytes: number;
  reclaimableTasks: number;
  reclaimableMessages: number;
  reclaimableAttachments: number;
  protectedBytes: number;
  legacyRevisionsBytes: number;
  legacyRevisionsTasks: number;
  legacyRevisionsMessages: number;
  excludedBytes: number;
  excludedFiles: number;
  retentionDays: TeamRetentionDays;
  generation: string;
  activeDeleteJob?: {
    jobId: string;
    startedAt: number;
    totalFiles: number;
    processedFiles: number;
    deletedTasks: number;
    deletedBytes: number;
  };
};

export type TeamStorageDeletePreview = {
  cutoffAt?: number;
  affectedTasks: number;
  affectedMessages: number;
  affectedAttachments: number;
  affectedBytes: number;
  legacyRevisionsProtectedBytes: number;
  generation: string;
};

export type TeamStorageDeleteResult = {
  deletedTasks: number;
  deletedMessages: number;
  deletedAttachments: number;
  deletedBytes: number;
  failedCount: number;
  skippedCount: number;
  failedItems?: string[];
  generation: string;
};

export type TeamStorageRetentionResult = {
  retentionDays: TeamRetentionDays;
  generation: string;
  deleteResult?: TeamStorageDeleteResult;
};
