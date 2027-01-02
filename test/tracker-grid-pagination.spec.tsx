import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TrackerGrid, TrackerGridRow, TrackerTemplate } from '@/lib/tracker-api';

const idle = { mutateAsync: vi.fn(), isPending: false };
const empty = { data: undefined, isLoading: false, error: null };

vi.mock('@/lib/queries/tracker', () => ({
  useTemplateGeoVerifications: () => empty,
  useUploadGeoVerification: () => idle,
  useOverrideGeoVerification: () => idle,
  useSaveTrackerBatch: () => idle,
  useSaveTrackerBatchOnBehalf: () => idle,
  useRaiseTrackerBlocker: () => idle,
  useClearTrackerBlocker: () => idle,
  useRecordGeoVerification: () => empty,
  useTrackerRecordHistory: () => empty,
  useRecordPeriodHistory: () => empty,
  useRecordExtensions: () => empty,
  useGrantExtension: () => idle,
  useTrackerProofs: () => empty,
  useUploadProofPhoto: () => idle,
  useDeleteProofPhoto: () => idle,
  useCaptureProofLocation: () => idle,
  useStudentDetails: () => empty,
  useSaveStudentDetails: () => idle,
}));

import { TrackerEditableGrid } from '@/app/dashboard/tracker/_components/tracker-grid';

const template: TrackerTemplate = {
  id: 't1',
  code: 'DOCS',
  name: '10K Student Document Collection',
  description: null,
  target_type: 'student',
  completion_style: 'checklist',
  workflow_statuses: null,
  done_status: null,
  deadline: null,
  priority: 'high',
  recurrence_frequency: null,
  require_photo: false,
  require_location: false,
  require_geo_verification: false,
  status: 'active',
} as TrackerTemplate;

function makeRows(n: number): TrackerGridRow[] {
  return Array.from({ length: n }, (_, i) => ({
    record_id: `r-${i + 1}`,
    target_name: `Student ${i + 1}`,
    status: 'not_started',
    lifecycle: 'not_started',
    cells: [{ field_key: 'note', value: '' }],
    blocked: false,
    blocker: null,
    can_fill_self: true,
    can_fill_override: false,
    can_evidence: false,
    can_blocker: false,
  })) as TrackerGridRow[];
}

afterEach(cleanup);

describe('TrackerEditableGrid pagination & export count', () => {
  it('renders pagination controls, per-page selector, and full export row count', () => {
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    const grid: TrackerGrid = {
      columns: [
        {
          field_key: 'note',
          label: 'Note',
          field_type: 'text',
          source: 'input',
          options: null,
          source_path: null,
          required: false,
          visible_if: null,
          sort_order: 0,
        },
      ],
      rows: makeRows(50),
      total: 2500,
      limit: 50,
      offset: 0,
      has_more: true,
      counts: { done: 800, in_progress: 900, not_started: 800, overdue: 0, blocked: 0 },
    };

    render(
      <TrackerEditableGrid
        template={template}
        grid={grid}
        canFill
        canClear={false}
        canExport
        pagination={{ total: 2500, limit: 50, offset: 0, onPageChange, onPageSizeChange }}
      />,
    );

    expect(screen.getByText('Showing 1–50 of 2500')).toBeTruthy();
    const prev = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement;
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);

    fireEvent.click(next);
    expect(onPageChange).toHaveBeenCalledWith(50);

    fireEvent.change(screen.getByLabelText('Per page'), { target: { value: '100' } });
    expect(onPageSizeChange).toHaveBeenCalledWith(100);

    // Export dropdown should show total 2500, not 50
    fireEvent.click(screen.getByRole('button', { name: /Export/i }));
    expect(screen.getByText(/All 2500 rows with status, evidence and last update/)).toBeTruthy();
  });
});

