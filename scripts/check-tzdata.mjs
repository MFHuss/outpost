// Fails when this Node's time zone data predates Alberta's permanent UTC-6
// (tzdata 2026c or newer, ADR 0035). Run by CI, the deploy and the API image build.
const { node, tz } = process.versions;
const hour = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Edmonton',
  hourCycle: 'h23',
  hour: '2-digit',
}).format(new Date('2026-12-15T12:00:00Z'));

if (Number(hour) !== 6) {
  console.error(
    `Stale time zone data: Node ${node} (tzdata ${tz}) puts Calgary at UTC${Number(hour) - 12} in December 2026, expected UTC-6. Use the Node release in .nvmrc.`,
  );
  process.exit(1);
}
console.log(`Node ${node}, tzdata ${tz}: Calgary is on UTC-6 in December 2026.`);
