/* ===== Task reminders: due reminders pop up for the assignee ===== */
(function () {
  var busy = false;
  async function poll() {
    if (busy || typeof ME === 'undefined' || !ME || ME.role === 'client' || ME.role === 'superadmin') return;
    busy = true;
    try {
      var rows = await GET('/api/tasks/reminders/due');
      for (var i = 0; i < rows.length; i++) { toast('Task reminder: ' + rows[i].title + (rows[i].due_date ? ' (due ' + rows[i].due_date + ')' : '')); await POST('/api/tasks/' + rows[i].id + '/reminder/ack', {}); }
    } catch (e) { /* quiet */ } finally { busy = false; }
  }
  setTimeout(poll, 5000); setInterval(poll, 60000);
})();
