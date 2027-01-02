import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const idle = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };

vi.mock('@/lib/queries/tracker', () => ({
  useTrackerProofs: () => ({ data: { photos: [], location: null }, isLoading: false }),
  useUploadProofPhoto: () => idle,
  useCaptureProofLocation: () => idle,
  useDeleteProofPhoto: () => idle,
}));

import { RecordProofs } from '@/app/dashboard/tracker/_components/record-proofs';

afterEach(cleanup);

describe('RecordProofs photo upload options', () => {
  it('renders both Take photo (camera capture) and Upload (no capture) when editable', () => {
    render(
      <RecordProofs recordId="rec-1" requirePhoto requireLocation={false} editable />,
    );

    expect(screen.getByRole('button', { name: 'Take photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeTruthy();

    const cameraInput = screen.getByLabelText('Take photo input') as HTMLInputElement;
    const uploadInput = screen.getByLabelText('Upload photo input') as HTMLInputElement;
    expect(cameraInput.getAttribute('capture')).toBe('environment');
    expect(uploadInput.getAttribute('capture')).toBeNull();
  });
});

