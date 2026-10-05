window.Courseware = window.Courseware || {};
(function() {
  var C = window.Courseware;

  function getQuestions(ch) {
    var q = [];
    var types = ch.questions || {};
    if (types.guided) q = q.concat(types.guided);
    if (types.exploratory) q = q.concat(types.exploratory);
    if (types.practical) q = q.concat(types.practical);
    return q;
  }

  function buildReportModel(data) {
    var allAnswers = C.answers.getAll();
    var completed = C.progress.get();
    var s = C.stats.get();
    var total = 0;
    for (var i = 0; i < data.parts.length; i++) {
      total += (data.parts[i].chapters || []).length;
    }
    if (total === 0) total = 1;

    var parts = [];
    for (var i = 0; i < data.parts.length; i++) {
      var part = data.parts[i];
      var chs = [];
      for (var j = 0; j < (part.chapters || []).length; j++) {
        var ch = part.chapters[j];
        var chAnswers = allAnswers[ch.id] || {};
        var hasAnswers = false;
        for (var key in chAnswers) {
          if (chAnswers.hasOwnProperty(key)) { hasAnswers = true; break; }
        }
        if (!hasAnswers) continue;

        var questions = getQuestions(ch);
        var qas = [];
        for (var k = 0; k < questions.length; k++) {
          qas.push({
            question: questions[k],
            answer: chAnswers[k] || '(Unanswered)',
          });
        }
        chs.push({ title: ch.title, questions: qas });
      }
      if (chs.length > 0) {
        parts.push({ title: part.title, chapters: chs });
      }
    }

    return {
      title: data.title,
      generatedAt: new Date().toLocaleString('en-US'),
      completed: completed.length,
      total: total,
      minutes: Math.round(s.minutes || 0),
      parts: parts,
    };
  }

  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 0);
  }

  C.exportMarkdown = function() {
    var data = window.COURSEWARE_DATA;
    var model = buildReportModel(data);

    var lines = [
      '# ' + C.escapeMd(model.title) + ' Study Report',
      '',
      'Generated: ' + model.generatedAt,
      'Chapters completed: ' + model.completed + ' / ' + model.total,
      'Total study time: ' + model.minutes + ' min',
      '',
    ];

    for (var i = 0; i < model.parts.length; i++) {
      var part = model.parts[i];
      lines.push('## ' + C.escapeMd(part.title));
      for (var j = 0; j < part.chapters.length; j++) {
        var ch = part.chapters[j];
        lines.push('### ' + C.escapeMd(ch.title));
        for (var k = 0; k < ch.questions.length; k++) {
          var qa = ch.questions[k];
          lines.push('**Q:** ' + C.escapeMd(qa.question));
          lines.push('');
          lines.push('**A:** ' + C.escapeMd(qa.answer));
          lines.push('');
        }
      }
    }

    var blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, 'study-report.md');
  };

  C.exportText = function() {
    var data = window.COURSEWARE_DATA;
    var model = buildReportModel(data);
    var lines = [
      model.title + ' Study Report',
      'Generated: ' + model.generatedAt,
      'Chapters completed: ' + model.completed + ' / ' + model.total,
      'Total study time: ' + model.minutes + ' min',
      '',
    ];

    for (var i = 0; i < model.parts.length; i++) {
      var part = model.parts[i];
      lines.push('[' + part.title + ']');
      for (var j = 0; j < part.chapters.length; j++) {
        var ch = part.chapters[j];
        lines.push('  ' + ch.title);
        for (var k = 0; k < ch.questions.length; k++) {
          var qa = ch.questions[k];
          lines.push('    Q: ' + qa.question);
          lines.push('    A: ' + qa.answer);
          lines.push('');
        }
      }
    }

    var blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, 'study-report.txt');
  };

  C.renderPrintView = function(container) {
    var data = window.COURSEWARE_DATA;
    var model = buildReportModel(data);

    var html = '<div class="print-header">' +
      '<h1>' + C.escapeHtml(model.title) + ' Study Report</h1>' +
      '<p>Generated: ' + C.escapeHtml(model.generatedAt) + '</p>' +
      '<p>Chapters completed: ' + model.completed + ' / ' + model.total + ' · Total study time: ' + model.minutes + ' min</p>' +
      '</div>';

    for (var i = 0; i < model.parts.length; i++) {
      var part = model.parts[i];
      html += '<section class="print-part"><h2>' + C.escapeHtml(part.title) + '</h2>';
      for (var j = 0; j < part.chapters.length; j++) {
        var ch = part.chapters[j];
        html += '<section class="print-chapter"><h3>' + C.escapeHtml(ch.title) + '</h3>';
        for (var k = 0; k < ch.questions.length; k++) {
          var qa = ch.questions[k];
          html += '<div class="print-qa">' +
            '<p class="print-q"><strong>Q:</strong> ' + C.escapeHtml(qa.question) + '</p>' +
            '<p class="print-a"><strong>A:</strong> ' + C.escapeHtml(qa.answer).replace(/\n/g, '<br>') + '</p>' +
            '</div>';
        }
        html += '</section>';
      }
      html += '</section>';
    }

    container.innerHTML = html;
  };
})();
