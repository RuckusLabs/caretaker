// Used by the in-app inbox and the push worker. Preserve unknown messages verbatim.
const days = {
  Sun: 'domingo',
  Mon: 'lunes',
  Tue: 'martes',
  Wed: 'miércoles',
  Thu: 'jueves',
  Fri: 'viernes',
  Sat: 'sábado',
};
const period = (kind) => (kind === 'morning' ? 'mañana' : 'tarde');
const date = (iso) =>
  new Date(iso + 'T12:00:00-07:00').toLocaleDateString('es-MX', {
    timeZone: 'America/Phoenix',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
export function spanishNotice(body) {
  if (body === 'You have a new update.') return 'Tienes una nueva notificación.';
  if (body === 'Your shift is ending. Remember to clock out when you finish.')
    return 'Tu turno está por terminar. Recuerda registrar tu salida cuando termines.';
  if (body === 'You’re still clocked in 15 minutes past your shift. Please clock out if you’ve finished.')
    return 'Tu turno terminó hace 15 minutos. Si ya terminaste, registra tu salida.';
  let match = /^Your (morning|evening) shift starts soon\.$/.exec(body);
  if (match) return `Tu turno de la ${period(match[1])} está por empezar.`;
  match = /^Weekly (morning|evening) shifts on ([A-Za-z, ]+) starting (\d{4}-\d\d-\d\d)\.$/.exec(body);
  if (match) {
    const list = match[2].split(', ').map((day) => days[day]);
    if (list.every(Boolean))
      return `Turnos semanales por la ${period(match[1])} (${list.join(', ')}) a partir del ${date(match[3])}.`;
  }
  match = /^Your recurring schedule changed from (\d{4}-\d\d-\d\d)\.$/.exec(body);
  if (match) return `Tu horario semanal cambió a partir del ${date(match[1])}.`;
  match = /^A shift on (\d{4}-\d\d-\d\d) was (canceled|reassigned)\.$/.exec(body);
  if (match) return `Se ${match[2] === 'canceled' ? 'canceló' : 'reasignó'} un turno del ${date(match[1])}.`;
  match = /^Your (morning|evening) shift on (\d{4}-\d\d-\d\d) was (updated|scheduled)\.$/.exec(body);
  if (match)
    return `Se ${match[3] === 'updated' ? 'actualizó' : 'programó'} tu turno de la ${period(match[1])} del ${date(match[2])}.`;
  return body;
}
