import { fireEvent, render, screen } from '@testing-library/react';
import { AgentHistory } from '@/pages/AgentHistory';
import { recordDecision } from '@/services/autopilot/history';

test('history filters decisions by agent and status', async () => {
  await recordDecision('analyst', 'completed', 'Laporan tersedia');
  await recordDecision('editor', 'rejected', 'Klaim tidak didukung');
  render(<AgentHistory />);
  expect(await screen.findByText('Laporan tersedia')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Agen'), { target: { value: 'editor' } });
  expect(screen.queryByText('Laporan tersedia')).toBeNull();
  expect(screen.getByText('Klaim tidak didukung')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
  expect(screen.getByText(/Tidak ada hasil/)).toBeTruthy();
});
