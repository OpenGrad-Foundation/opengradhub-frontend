import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TrackerAssignable } from '@/lib/tracker-api';

const assignable = vi.fn();
vi.mock('@/lib/queries/tracker', () => ({
  useTrackerAssignable: () => assignable(),
}));

import { AudiencePicker } from '@/app/dashboard/tracker/_components/audience-picker';

function makeStaff(n: number): TrackerAssignable[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `f-${i + 1}`,
    name: `Fellow ${String(i + 1).padStart(3, '0')}`,
    role: 'FELLOW',
    state: 'TAMIL_NADU',
    district: 'Coimbatore',
    programmes: [],
    schools: [],
  }));
}

afterEach(cleanup);

describe('AudiencePicker pagination', () => {
  it('windows checkboxes to 50 per page while Select all picks all matching staff', () => {
    assignable.mockReturnValue({ data: makeStaff(120), isLoading: false });
    const onChange = vi.fn();

    render(<AudiencePicker canAuthor selected={new Set()} onChange={onChange} />);

    // Only 50 checkboxes rendered on page 1
    expect(screen.getAllByRole('checkbox')).toHaveLength(50);
    expect(screen.getByText('Showing 1–50 of 120')).toBeTruthy();

    // Select all selects all 120 matching IDs across pages
    fireEvent.click(screen.getByRole('button', { name: 'Select all 120' }));
    const picked = onChange.mock.calls[0][0] as Set<string>;
    expect(picked.size).toBe(120);

    // Next page renders rows 51-100
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Showing 51–100 of 120')).toBeTruthy();
    expect(screen.getByText('Fellow 051')).toBeTruthy();
    expect(screen.queryByText('Fellow 001')).toBeNull();
  });
});

