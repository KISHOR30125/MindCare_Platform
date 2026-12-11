import fs from 'node:fs';
import path from 'node:path';

describe('Vercel Hobby Cron & GitHub Preparation', () => {
  test('vercel.json uses a valid daily cron schedule compliant with Vercel Hobby', () => {
    const raw = fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8');
    const parsed = JSON.parse(raw) as { crons: { path: string; schedule: string }[] };
    expect(Array.isArray(parsed.crons)).toBe(true);
    expect(parsed.crons.length).toBeGreaterThan(0);

    for (const job of parsed.crons) {
      expect(job.schedule).not.toContain('*/');
      const parts = job.schedule.trim().split(/\s+/);
      expect(parts).toHaveLength(5);
      // Daily schedule requires fixed integer minute and hour
      expect(/^\d+$/.test(parts[0])).toBe(true);
      expect(/^\d+$/.test(parts[1])).toBe(true);
    }
  });

  test('reminders API route supports GET and POST with CRON_SECRET and atomic claiming', () => {
    const routeSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/app/api/appointments/reminders/route.ts'),
      'utf8'
    );
    expect(routeSrc).toContain('export async function GET(');
    expect(routeSrc).toContain('export async function POST(');
    expect(routeSrc).toContain('process.env.CRON_SECRET');
    expect(routeSrc).toContain(".eq('reminder_24h_sent', false)");
    expect(routeSrc).toContain(".eq('reminder_1h_sent', false)");
  });

  test('30-minute alternative schedulers exist for GitHub Actions and Supabase pg_cron', () => {
    const ghWorkflow = fs.readFileSync(
      path.join(process.cwd(), '.github/workflows/appointment-reminders.yml'),
      'utf8'
    );
    expect(ghWorkflow).toContain("cron: '*/30 * * * *'");
    expect(ghWorkflow).toContain('/api/appointments/reminders');

    const pgCronSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/005_pg_cron_reminders.sql'),
      'utf8'
    );
    expect(pgCronSql).toContain('dispatch_in_app_appointment_reminders');
    expect(pgCronSql).toContain('cron.schedule');
  });

  test('.gitignore excludes build artifacts, dependencies, and secrets', () => {
    const gitignore = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf8');
    for (const entry of ['node_modules/', '.next/', '.vercel/', '.env', '.env.local']) {
      expect(gitignore).toContain(entry);
    }
  });
});
