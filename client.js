window.__ModuleLoader__.load({
  id: 'dsh-local-voice',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;

    exports.inject = ['slots'];

    var API = '/local-voice';
    var EVENT_LABELS = {
      started: '任务开始',
      approval: '需要授权',
      question: '需要选择 / 确认',
      completed: '任务完成',
      aborted: '用户取消',
      interrupted: '任务中断',
      error: '任务出错',
      blocked: '执行受阻',
      'max-tokens': '输出截断',
      forked: '会话分叉'
    };
    var TABS = [
      { key: 'overview', label: '总览', icon: '◎' },
      { key: 'session', label: '会话与频率', icon: '◷' },
      { key: 'events', label: '事件与语音池', icon: '♫' },
      { key: 'reader', label: '本地模型与全文', icon: '◉' },
      { key: 'service', label: '模型服务', icon: '▸' },
      { key: 'advanced', label: '高级', icon: '⚙' }
    ];

    var STYLES = [
      '.lv-root{--lv-accent:#2563eb;--lv-accent-soft:rgba(37,99,235,.12);--lv-line:var(--dsw-border-color,rgba(128,128,128,.24));--lv-card:var(--dsw-bg-secondary,rgba(128,128,128,.06));--lv-fg:var(--dsw-text-primary,inherit);--lv-muted:var(--dsw-text-secondary,rgba(128,128,128,.85));display:flex;flex-direction:column;gap:14px;max-width:820px;padding:4px 0;font-size:13px;color:var(--lv-fg);line-height:1.5}',
      '.lv-root *{box-sizing:border-box}',
      '.lv-head{display:flex;flex-direction:column;gap:4px;padding:2px 0 6px;border-bottom:1px solid var(--lv-line)}',
      '.lv-title{font-size:16px;font-weight:700;letter-spacing:.2px;display:flex;align-items:center;gap:8px}',
      '.lv-title-badge{font-size:10px;font-weight:600;padding:2px 7px;border-radius:999px;background:var(--lv-accent-soft);color:var(--lv-accent)}',
      '.lv-sub{font-size:12px;color:var(--lv-muted)}',
      '.lv-tabs{display:flex;flex-wrap:wrap;gap:6px;padding:4px;background:var(--lv-card);border:1px solid var(--lv-line);border-radius:10px}',
      '.lv-tab{display:inline-flex;align-items:center;gap:6px;padding:7px 13px;border:0;border-radius:7px;background:transparent;color:var(--lv-muted);font-size:12.5px;font-weight:500;cursor:pointer;transition:background .15s,color .15s,box-shadow .15s}',
      '.lv-tab:hover{color:var(--lv-fg);background:rgba(128,128,128,.1)}',
      '.lv-tab.lv-active{background:var(--lv-accent);color:#fff;font-weight:600;box-shadow:0 2px 6px rgba(37,99,235,.28)}',
      '.lv-status{display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:9px;font-size:12.5px;border:1px solid transparent;transition:opacity .2s;min-height:36px}',
      '.lv-status.lv-idle{background:var(--lv-card);color:var(--lv-muted);border-color:var(--lv-line)}',
      '.lv-status.lv-busy{background:rgba(37,99,235,.1);color:var(--lv-accent);border-color:rgba(37,99,235,.3)}',
      '.lv-status.lv-ok{background:rgba(22,163,74,.1);color:#16a34a;border-color:rgba(22,163,74,.3)}',
      '.lv-status.lv-error{background:rgba(220,38,38,.1);color:#dc2626;border-color:rgba(220,38,38,.3)}',
      '.lv-spinner{width:12px;height:12px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;animation:lv-spin .7s linear infinite;flex:none}',
      '@keyframes lv-spin{to{transform:rotate(360deg)}}',
      '.lv-card{display:flex;flex-direction:column;gap:12px;padding:16px;background:var(--lv-card);border:1px solid var(--lv-line);border-radius:12px}',
      '.lv-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--lv-line)}',
      '.lv-card-title{font-size:14px;font-weight:650;display:flex;align-items:center;gap:7px}',
      '.lv-card-title::before{content:"";width:3px;height:15px;border-radius:2px;background:var(--lv-accent);flex:none}',
      '.lv-chip{font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--lv-line);color:var(--lv-muted);white-space:nowrap}',
      '.lv-chip.lv-on{background:rgba(22,163,74,.12);color:#16a34a;border-color:rgba(22,163,74,.3)}',
      '.lv-chip.lv-off{background:rgba(220,38,38,.08);color:#dc2626;border-color:rgba(220,38,38,.25)}',
      '.lv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}',
      '.lv-field{display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.lv-label{font-size:12px;font-weight:600;color:var(--lv-fg)}',
      '.lv-hint{font-size:11px;color:var(--lv-muted);line-height:1.45}',
      '.lv-input,.lv-select,.lv-textarea{width:100%;padding:7px 10px;border:1px solid var(--lv-line);border-radius:8px;background:var(--dsw-bg-primary,rgba(255,255,255,.55));color:var(--lv-fg);font-size:12.5px;font-family:inherit;outline:none;transition:border-color .15s,box-shadow .15s}',
      '.lv-input:focus,.lv-select:focus,.lv-textarea:focus{border-color:var(--lv-accent);box-shadow:0 0 0 3px var(--lv-accent-soft)}',
      '.lv-textarea{min-height:74px;font-family:ui-monospace,Consolas,monospace;font-size:12px;resize:vertical}',
      '.lv-mono{font-family:ui-monospace,Consolas,monospace;font-size:11.5px}',
      '.lv-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.lv-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;padding:6px 12px;border-radius:8px;border:1px solid var(--lv-line);background:var(--dsw-bg-primary,rgba(255,255,255,.6));color:var(--lv-fg);font-size:12px;font-weight:550;cursor:pointer;transition:background .14s,border-color .14s,transform .1s,box-shadow .14s;white-space:nowrap}',
      '.lv-btn:hover:not(:disabled){background:var(--lv-accent-soft);border-color:var(--lv-accent);color:var(--lv-accent)}',
      '.lv-btn:active:not(:disabled){transform:translateY(1px);box-shadow:inset 0 1px 2px rgba(0,0,0,.12)}',
      '.lv-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.lv-btn-primary{background:var(--lv-accent);border-color:var(--lv-accent);color:#fff;box-shadow:0 2px 6px rgba(37,99,235,.22)}',
      '.lv-btn-primary:hover:not(:disabled){background:#1d4ed8;border-color:#1d4ed8;color:#fff}',
      '.lv-btn-danger:hover:not(:disabled){background:rgba(220,38,38,.1);border-color:#dc2626;color:#dc2626}',
      '.lv-btn-sm{min-height:26px;padding:3px 9px;font-size:11.5px}',
      '.lv-check{display:flex;align-items:flex-start;gap:9px;cursor:pointer;padding:4px 0}',
      '.lv-check input{margin-top:3px;accent-color:var(--lv-accent);flex:none}',
      '.lv-check-body{display:flex;flex-direction:column;gap:1px}',
      '.lv-stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px}',
      '.lv-stat{padding:11px 12px;border-radius:9px;border:1px solid var(--lv-line);background:var(--dsw-bg-primary,rgba(255,255,255,.4))}',
      '.lv-stat-k{font-size:11px;color:var(--lv-muted);margin-bottom:3px}',
      '.lv-stat-v{font-size:13.5px;font-weight:650;word-break:break-all}',
      '.lv-list{display:flex;flex-direction:column;gap:6px}',
      '.lv-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border:1px solid var(--lv-line);border-radius:8px;background:var(--dsw-bg-primary,rgba(255,255,255,.35))}',
      '.lv-item-name{font-size:12px;word-break:break-all;flex:1;min-width:0}',
      '.lv-pool{border:1px solid var(--lv-line);border-radius:10px;padding:10px 12px;background:var(--dsw-bg-primary,rgba(255,255,255,.3));display:flex;flex-direction:column;gap:7px}',
      '.lv-pool-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.lv-pool-name{font-weight:650;font-size:13px}',
      '.lv-log{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--lv-muted);white-space:pre-wrap;margin:0;max-height:200px;overflow:auto;padding:10px;border:1px solid var(--lv-line);border-radius:8px;background:var(--dsw-bg-primary,rgba(255,255,255,.4))}',
      '.lv-sep{height:1px;background:var(--lv-line);margin:2px 0}',
      '.lv-slider{width:100%;accent-color:var(--lv-accent)}',
      '.lv-svc{border:1px solid var(--lv-line);border-radius:10px;padding:11px 13px;background:var(--dsw-bg-primary,rgba(255,255,255,.3));display:flex;flex-direction:column;gap:9px}',
      '.lv-svc.lv-svc-active{border-color:var(--lv-accent);box-shadow:0 0 0 2px var(--lv-accent-soft)}',
      '.lv-svc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.lv-svc-title{font-weight:650;font-size:13px}',
      '.lv-progress{height:6px;border-radius:3px;background:var(--lv-line);overflow:hidden}',
      '.lv-progress-bar{height:100%;background:var(--lv-accent);transition:width .3s}'
    ].join('\n');

    function requestJson(path, options) {
      return fetch(API + path, options).then(function (response) {
        return response.text().then(function (text) {
          var data = {};
          try { data = text ? JSON.parse(text) : {}; } catch (error) { data = {}; }
          if (!response.ok || !data.ok) {
            var failure = new Error((data && data.error) || ('HTTP ' + response.status));
            failure.status = response.status;
            throw failure;
          }
          return data;
        });
      });
    }

    function postJson(path, payload) {
      return requestJson(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload || {})
      });
    }

    function formatBytes(value) {
      var n = Number(value) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
      return (n / 1073741824).toFixed(2) + ' GB';
    }

    /** Describe a read result, including the interrupted case. */
    function readResultText(result) {
      if (!result) return '朗读没有返回结果';
      if (result.stopped) return '朗读已停止';
      if (result.ok === false) return '朗读失败：' + (result.reason || result.error || '未知原因');
      return '已朗读本轮全文：' + (result.chunks || 0) + ' 段 / ' + (result.chars || 0) + ' 字';
    }

    function friendlyError(error) {
      var message = (error && error.message) || '未知错误';
      if (error && error.status === 401) return '需要重新登录 DSH（401）';
      if (error && error.status === 403) return '无权访问本地设置接口（403）';
      return message;
    }

    function draftsOf(settings) {
      return {
        pinnedSessionId: settings.pinnedSessionId || '',
        hintsDir: settings.hintsDir || '',
        readerHost: settings.readerHost || '',
        readerPort: String(settings.readerPort),
        readerHealthPath: settings.readerHealthPath || '',
        readerTtsPath: settings.readerTtsPath || '',
        readerVoicesPath: settings.readerVoicesPath || '',
        readerModel: settings.readerModel || '',
        readerVoice: settings.readerVoice || '',
        readerSpeed: String(settings.readerSpeed),
        readerVolume: String(settings.readerVolume ?? 0.9),
        readerTimeoutMs: String(settings.readerTimeoutMs),
        minDurationMs: String(settings.minDurationMs),
        debounceMs: String(settings.debounceMs),
        cooldownMs: String(settings.cooldownMs),
        maxPerMinute: String(settings.maxPerMinute),
        delayMs: String(settings.delayMs),
        maxChunkChars: String(settings.maxChunkChars),
        readMaxChars: String(settings.readMaxChars),
        volume: String(Math.round(settings.volume * 100)),
        readerParams: JSON.stringify(settings.readerParams || {}, null, 2),
        launchProfiles: JSON.stringify(settings.launchProfiles || [], null, 2)
      };
    }

    function LocalVoiceSettings() {
      var stateRef = useRef(null);
      var mountedRef = useRef(true);
      var saveChainRef = useRef(Promise.resolve());
      var toastTimerRef = useRef(null);
      var state = useState(null);
      var data = state[0];
      var setState = state[1];
      var toast = useState({ kind: 'idle', text: '准备就绪' });
      var status = toast[0];
      var setStatus = toast[1];
      var busy = useState('');
      var active = busy[0];
      var setBusy = busy[1];
      var tab = useState('overview');
      var activeTab = tab[0];
      var setActiveTab = tab[1];
      var drafts = useState({});
      var draftValues = drafts[0];
      var setDrafts = drafts[1];
      var newPool = useState('');
      var poolName = newPool[0];
      var setPoolName = newPool[1];
      var voiceDraft = useState({ name: '', transcript: '' });
      var voiceForm = voiceDraft[0];
      var setVoiceForm = voiceDraft[1];

      function notify(text, kind) {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        if (!mountedRef.current) return;
        setStatus({ kind: kind || 'idle', text: text });
        if (kind === 'ok' || kind === 'error') {
          toastTimerRef.current = setTimeout(function () {
            if (mountedRef.current) setStatus({ kind: 'idle', text: '就绪' });
          }, 5000);
        }
      }

      function applyState(next) {
        stateRef.current = next;
        if (mountedRef.current) {
          setState(next);
          setDrafts(draftsOf(next.settings));
        }
      }

      function reload() {
        return requestJson('/state', { headers: { accept: 'application/json' } }).then(applyState);
      }

      useEffect(function () {
        reload()
          .then(function () { notify('配置已加载', 'ok'); })
          .catch(function (error) { notify('读取状态失败：' + friendlyError(error), 'error'); });
        return function () {
          mountedRef.current = false;
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        };
      }, []);

      // Poll the host runtime revision: when plugin files are hot-reloaded,
      // refresh the renderer so the latest client.js is picked up.
      var pollRef = useRef(null);
      useEffect(function () {
        if (typeof window === 'undefined' || !window.location || typeof setInterval !== 'function') return;
        var baseline = null;
        var stopped = false;
        function poll() {
          requestJson('/version', { headers: { accept: 'application/json' } }).then(function (info) {
            if (stopped || !info) return;
            if (baseline === null) { baseline = info.rev; return; }
            if (info.rev && info.rev !== baseline) {
              stopped = true;
              if (pollRef.current) clearInterval(pollRef.current);
              notify('检测到插件已更新，正在刷新界面…', 'busy');
              setTimeout(function () { window.location.reload(); }, 800);
            }
          }).catch(function () {});
        }
        poll();
        pollRef.current = setInterval(poll, 4000);
        return function () {
          stopped = true;
          if (pollRef.current) clearInterval(pollRef.current);
        };
      }, []);

      // While the engine download runs, refresh the panel so progress moves.
      useEffect(function () {
        var download = data && data.engine && data.engine.download;
        if (!download || download.status !== 'running') return;
        var timer = setTimeout(function () { reload().catch(function () {}); }, 1500);
        return function () { clearTimeout(timer); };
      }, [data]);

      function persistPatch(patch, message) {
        notify('正在保存设置…', 'busy');
        var run = saveChainRef.current.then(function () {
          return postJson('/settings', patch);
        });
        saveChainRef.current = run.catch(function () {});
        return run.then(function (next) {
          applyState(next);
          notify(message || '设置已保存', 'ok');
          if ('readerHost' in patch || 'readerPort' in patch || 'readerHealthPath' in patch) {
            postJson('/health', {}).then(function (health) {
              if (!mountedRef.current || !stateRef.current) return;
              stateRef.current = Object.assign({}, stateRef.current, { reader: health.reader });
              setState(stateRef.current);
            }).catch(function () {});
          }
          return next;
        }).catch(function (error) {
          notify('保存失败：' + friendlyError(error), 'error');
          return null;
        });
      }

      function commit(field, transform, extraPatch) {
        var current = stateRef.current;
        if (!current) return;
        var raw = draftValues[field];
        var value = transform ? transform(raw) : raw;
        if (value === null || value === undefined) return;
        var patch = Object.assign({}, extraPatch || {});
        patch[field] = value;
        if (current.settings[field] === value && Object.keys(extraPatch || {}).length === 0) return;
        persistPatch(patch);
      }

      function commitNumber(field, min, max, integer) {
        var raw = Number(draftValues[field]);
        if (!isFinite(raw) || raw < min || raw > max) {
          notify(field + ' 须为 ' + min + '–' + max + ' 之间的数字', 'error');
          setDrafts(Object.assign({}, draftValues, { [field]: String(stateRef.current.settings[field]) }));
          return;
        }
        commit(field, function () { return integer ? Math.round(raw) : raw; });
      }

      function action(key, label, request, success) {
        if (active) return;
        setBusy(key);
        notify(label || '正在处理…', 'busy');
        saveChainRef.current.then(request).then(function (result) {
          if (result && (result.settings || result.state)) applyState(result.state || result);
          notify(typeof success === 'function' ? success(result) : success, 'ok');
        }).catch(function (error) {
          notify('操作失败：' + friendlyError(error), 'error');
        }).finally(function () {
          if (mountedRef.current) setBusy('');
        });
      }

      function btn(key, label, onClick, opts) {
        var options = opts || {};
        var isBusy = active === key;
        var className = 'lv-btn' + (options.primary ? ' lv-btn-primary' : '') + (options.danger ? ' lv-btn-danger' : '') + (options.small ? ' lv-btn-sm' : '');
        return h('button', {
          type: 'button',
          className: className,
          disabled: !!active || options.disabled,
          'aria-busy': isBusy ? 'true' : undefined,
          onClick: onClick
        }, isBusy ? h('span', { className: 'lv-spinner' }) : null, isBusy ? '处理中…' : label);
      }

      function labelBlock(title, child, hint) {
        return h('div', { className: 'lv-field' },
          h('div', { className: 'lv-label' }, title),
          child,
          hint ? h('div', { className: 'lv-hint' }, hint) : null
        );
      }

      function checkbox(key, text, hint) {
        return h('label', { className: 'lv-check' },
          h('input', {
            type: 'checkbox',
            checked: !!data.settings[key],
            onChange: function (event) {
              var patch = {};
              patch[key] = event.target.checked;
              persistPatch(patch, '已更新：' + text);
            }
          }),
          h('span', { className: 'lv-check-body' },
            h('span', null, text),
            hint ? h('span', { className: 'lv-hint' }, hint) : null
          )
        );
      }

      function numberField(key, min, max, integer, title, hint) {
        return labelBlock(title, h('input', {
          className: 'lv-input',
          type: 'number',
          min: min,
          max: max,
          value: draftValues[key] || '',
          onChange: function (event) {
            setDrafts(Object.assign({}, draftValues, { [key]: event.target.value }));
          },
          onBlur: function () { commitNumber(key, min, max, integer); },
          onKeyDown: function (e) { if (e.key === 'Enter') e.currentTarget.blur(); }
        }), hint);
      }

      function textField(key, title, hint, onCommit) {
        return labelBlock(title, h('input', {
          className: 'lv-input',
          value: draftValues[key] || '',
          onChange: function (event) {
            setDrafts(Object.assign({}, draftValues, { [key]: event.target.value }));
          },
          onBlur: function () { if (onCommit) onCommit(); else commit(key, function (v) { return v; }); },
          onKeyDown: function (e) { if (e.key === 'Enter') e.currentTarget.blur(); }
        }), hint);
      }

      function card(title, badge) {
        var children = Array.prototype.slice.call(arguments, 2);
        var head = h('div', { className: 'lv-card-head' },
          h('div', { className: 'lv-card-title' }, title),
          badge || null
        );
        return h.apply(null, ['section', { className: 'lv-card' }, head].concat(children));
      }

      function uploadToPool(pool, file) {
        if (!file || !pool) return;
        var reader = new FileReader();
        reader.onload = function () {
          var raw = String(reader.result || '');
          var comma = raw.indexOf(',');
          var base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
          action('upload-' + pool, '正在上传 ' + file.name + '…', function () {
            return postJson('/hints/upload', { pool: pool, fileName: file.name, dataBase64: base64 });
          }, '已上传 ' + file.name + ' 到语音池 ' + pool);
        };
        reader.onerror = function () { notify('读取音频文件失败', 'error'); };
        reader.readAsDataURL(file);
      }

      function uploadVoice(file) {
        if (!file) return;
        var name = String(voiceForm.name || '').trim() || file.name.replace(/\.[^.]+$/, '');
        var transcript = String(voiceForm.transcript || '').trim();
        if (!transcript) {
          notify('请先逐字填写这段录音里说的话', 'error');
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          var raw = String(reader.result || '');
          var comma = raw.indexOf(',');
          var base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
          action('voice-upload', '正在上传音色 ' + name + '…', function () {
            return postJson('/voices/upload', { name: name, dataBase64: base64, transcript: transcript });
          }, function () {
            setVoiceForm({ name: '', transcript: '' });
            return '已添加参考音色：' + name;
          });
        };
        reader.onerror = function () { notify('读取音频文件失败', 'error'); };
        reader.readAsDataURL(file);
      }

      if (!data) {
        return h('div', { className: 'lv-root' },
          h('style', null, STYLES),
          h('div', { className: 'lv-status lv-busy' }, h('span', { className: 'lv-spinner' }), '正在读取本地语音设置…')
        );
      }

      var settings = data.settings;
      var poolNames = Object.keys(data.pools || {});
      var eventKeys = data.eventKeys || Object.keys(EVENT_LABELS);
      var reader = data.reader || {};
      var voices = Array.isArray(reader.voices) ? reader.voices.map(function (v) {
        return typeof v === 'string' ? { id: v, label: v } : { id: v.id || v.name, label: v.label || v.id || v.name };
      }) : [];
      var totalClips = poolNames.reduce(function (n, k) { return n + (data.pools[k] || []).length; }, 0);
      var engine = data.engine || {};
      var download = engine.download || { status: 'idle' };
      var voiceLibrary = data.voices || [];
      var engineReady = !!engine.runtime && !!engine.model;
      var downloadPercent = download.total > 0 ? Math.min(100, Math.round(download.received / download.total * 100)) : 0;

      return h('div', { className: 'lv-root' },
        h('style', null, STYLES),

        h('div', { className: 'lv-head' },
          h('div', { className: 'lv-title' }, '本地语音播报', h('span', { className: 'lv-title-badge' }, 'LOCAL VOICE FRAMEWORK')),
          h('div', { className: 'lv-sub' }, '插件只做框架与整合：事件映射、语音池目录、本地小模型、固定会话与频率限制全部可视化配置。')
        ),

        h('div', { className: 'lv-tabs', role: 'tablist' },
          TABS.map(function (item) {
            var isActive = activeTab === item.key;
            return h('button', {
              key: item.key,
              type: 'button',
              role: 'tab',
              'aria-selected': isActive ? 'true' : 'false',
              className: 'lv-tab' + (isActive ? ' lv-active' : ''),
              onClick: function () {
                setActiveTab(item.key);
                notify('已切换到「' + item.label + '」');
              }
            }, h('span', null, item.icon), item.label);
          })
        ),

        h('div', {
          className: 'lv-status lv-' + (status.kind || 'idle'),
          role: 'status',
          'aria-live': 'polite'
        }, status.kind === 'busy' ? h('span', { className: 'lv-spinner' }) : null, status.text),

        activeTab === 'overview' && card('运行状态',
          h('span', { className: 'lv-chip ' + (settings.enabled ? 'lv-on' : 'lv-off') }, settings.enabled ? '已启用' : '已关闭'),
          h('div', { className: 'lv-stat-grid' },
            h('div', { className: 'lv-stat' },
              h('div', { className: 'lv-stat-k' }, '会话范围'),
              h('div', { className: 'lv-stat-v' }, settings.sessionScope === 'pinned' ? '固定会话' : '全部主会话')
            ),
            h('div', { className: 'lv-stat' },
              h('div', { className: 'lv-stat-k' }, '提示语音池'),
              h('div', { className: 'lv-stat-v' }, poolNames.length + ' 池 / ' + totalClips + ' 条')
            ),
            h('div', { className: 'lv-stat' },
              h('div', { className: 'lv-stat-k' }, '本地朗读服务'),
              h('div', { className: 'lv-stat-v' }, reader.ok ? (reader.engine || '已连接') : '未连接')
            ),
            h('div', { className: 'lv-stat' },
              h('div', { className: 'lv-stat-k' }, '已发现会话'),
              h('div', { className: 'lv-stat-v' }, (data.sessions || []).length + ' 个')
            )
          ),
          h('label', { className: 'lv-check' },
            h('input', {
              type: 'checkbox',
              checked: settings.readTrigger === 'completed',
              onChange: function (e) {
                var next = e.target.checked ? 'completed' : 'manual';
                persistPatch({ readTrigger: next }, next === 'completed'
                  ? '已开启自动朗读：任务完成后自动播放本轮全文'
                  : '已关闭自动朗读：需手动点朗读全文');
              }
            }),
            h('span', { className: 'lv-check-body' },
              h('span', null, '任务完成后自动朗读全文（默认关闭）'),
              h('span', { className: 'lv-hint' }, '开启后每个完成的回合自动用本地小模型朗读完整回复；受会话范围与频率限制约束。')
            )
          ),
          h('div', { className: 'lv-row' },
            h('span', { className: 'lv-label', style: { flex: 'none', minWidth: '64px' } }, '朗读音量'),
            h('input', {
              type: 'range',
              className: 'lv-slider',
              style: { flex: '1 1 160px', maxWidth: '240px' },
              min: 0,
              max: 100,
              step: 5,
              value: String(Math.round(Number(draftValues.readerVolume ?? 0.9) * 100)),
              onChange: function (e) {
                setDrafts(Object.assign({}, draftValues, { readerVolume: String(Number(e.target.value) / 100) }));
              },
              onMouseUp: function () { commitNumber('readerVolume', 0, 1, false); },
              onTouchEnd: function () { commitNumber('readerVolume', 0, 1, false); },
              onKeyUp: function () { commitNumber('readerVolume', 0, 1, false); }
            }),
            h('span', { className: 'lv-hint', style: { minWidth: '38px' } }, Math.round(Number(draftValues.readerVolume ?? 0.9) * 100) + '%')
          ),
          h('div', { className: 'lv-row' },
            btn('read', '朗读本轮全文', function () {
              action('read', '正在用本地小模型朗读…', function () { return postJson('/read', {}); }, function (r) {
                return readResultText(r);
              });
            }, { primary: true, disabled: !reader.ok }),
            btn('stop', '停止播放', function () {
              action('stop', '正在停止…', function () { return postJson('/stop', {}); }, '已停止播放');
            }),
            btn('health', '检测朗读服务', function () {
              action('health', '正在检测本地模型…', function () { return postJson('/health', {}); }, function (r) {
                return r.reader && r.reader.ok
                  ? '朗读服务已连接：' + (r.reader.engine || 'local')
                  : '朗读服务未连接：' + ((r.reader && r.reader.error) || 'unknown');
              });
            }),
            btn('reload', '刷新状态', function () {
              action('reload', '正在刷新…', reload, '状态已刷新');
            })
          ),
          h('div', { className: 'lv-sep' }),
          h('div', { className: 'lv-label' }, '最近播报'),
          h('pre', { className: 'lv-log' },
            (data.recent && data.recent.length)
              ? data.recent.slice(0, 8).map(function (item) {
                return new Date(item.time).toLocaleTimeString() + '  ' + (EVENT_LABELS[item.event] || item.event) + '  →  ' + item.pool + '/' + item.file;
              }).join('\n')
              : '暂无播报记录'
          )
        ),

        activeTab === 'session' && card('会话识别与防频繁响应',
          h('span', { className: 'lv-chip ' + (settings.sessionScope === 'pinned' ? 'lv-on' : '') },
            settings.sessionScope === 'pinned' ? '固定会话模式' : '全部会话'),
          checkbox('enabled', '启用插件总开关'),
          labelBlock('会话范围',
            h('select', {
              className: 'lv-select',
              value: settings.sessionScope,
              onChange: function (e) { persistPatch({ sessionScope: e.target.value }, '会话范围已更新'); }
            },
              h('option', { value: 'all' }, '所有主会话'),
              h('option', { value: 'pinned' }, '仅固定会话（只响指定会话）')
            ),
            '固定会话模式下，其他并行对话的完成、审批、提问全部静默。'
          ),
          h('div', { className: 'lv-field' },
            h('div', { className: 'lv-label' }, '固定会话 ID（可直接粘贴或输入）'),
            h('div', { className: 'lv-row' },
              h('input', {
                className: 'lv-input',
                style: { flex: '1 1 260px' },
                list: 'lv-session-options',
                placeholder: '粘贴 DSH 会话 ID，或点右侧「绑定最近活跃」',
                value: draftValues.pinnedSessionId || '',
                onChange: function (e) {
                  setDrafts(Object.assign({}, draftValues, { pinnedSessionId: e.target.value }));
                },
                onBlur: function () {
                  var value = (draftValues.pinnedSessionId || '').trim();
                  commit('pinnedSessionId', function () { return value; }, {
                    sessionScope: value ? 'pinned' : 'all'
                  });
                },
                onKeyDown: function (e) { if (e.key === 'Enter') e.currentTarget.blur(); }
              }),
              h('datalist', { id: 'lv-session-options' },
                (data.sessions || []).map(function (s) {
                  return h('option', { key: s.id, value: s.id }, s.label);
                })
              ),
              btn('bind', '绑定最近活跃', function () {
                var latest = (data.sessions || []).filter(function (s) { return !s.subagent; })[0] || data.sessions[0];
                if (!latest) { notify('暂无可用会话，请先在 DSH 中发一条消息', 'error'); return; }
                action('pin', '正在绑定会话…', function () { return postJson('/pin', { sessionId: latest.id }); }, '已绑定固定会话：' + latest.label);
              }, { primary: true }),
              btn('unbind', '解除固定', function () {
                action('pin', '正在解除…', function () { return postJson('/pin', { sessionId: '' }); }, '已解除固定会话，恢复全部会话播报');
              })
            ),
            h('div', { className: 'lv-hint' }, '输入/粘贴任意会话 ID 后离开输入框即保存并自动开启固定会话；清空则恢复全部会话。'),
            (data.sessions && data.sessions.length)
              ? h('div', { className: 'lv-list', style: { marginTop: '6px' } },
                data.sessions.slice(0, 6).map(function (s) {
                  return h('div', { className: 'lv-item', key: s.id },
                    h('span', { className: 'lv-item-name' },
                      h('span', { className: 'lv-mono' }, s.id.slice(-12)), ' · ', s.label, s.subagent ? ' [子代理]' : ''
                    ),
                    btn('pick-' + s.id, '填入', function () {
                      setDrafts(Object.assign({}, draftValues, { pinnedSessionId: s.id }));
                      persistPatch({ pinnedSessionId: s.id, sessionScope: 'pinned' }, '已填入并固定会话：' + s.label);
                    }, { small: true })
                  );
                })
              )
              : h('div', { className: 'lv-hint' }, '暂无会话记录；在 DSH 里发一条消息后此处会列出可绑定的会话。')
          ),
          checkbox('subagents', '子代理会话也参与播报', '默认关闭，避免后台子任务连环提醒。'),
          h('div', { className: 'lv-grid' },
            numberField('minDurationMs', 0, 600000, true, '忽略过短回合（毫秒）', '低于该时长的回合不播报'),
            numberField('debounceMs', 0, 600000, true, '同会话去抖（毫秒）', '同一会话两次播报最小间隔'),
            numberField('cooldownMs', 0, 600000, true, '全局冷却（毫秒）', '所有会话两次播报最小间隔，0 = 不限'),
            numberField('maxPerMinute', 0, 120, true, '每分钟最多播报次数', '0 = 不限，防止多对话频繁响'),
            numberField('delayMs', 0, 10000, true, '审批 / 提问等待毫秒数', '快速自动通过时不播报')
          )
        ),

        activeTab === 'events' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          card('提示语目录与播放方式', h('span', { className: 'lv-chip' }, poolNames.length + ' 个语音池'),
            (data.hintSets || []).length > 1
              ? labelBlock('提示音版本',
                h('select', {
                  className: 'lv-select',
                  value: data.hintsDir,
                  onChange: function (e) { persistPatch({ hintsDir: e.target.value }, '已切换提示音版本'); }
                }, (data.hintSets || []).map(function (set) {
                  return h('option', { key: set.dir, value: set.dir }, set.label);
                })),
                '插件 sounds/ 目录下每个以 hints 开头的文件夹是一套提示音；切换后事件映射不变。'
              )
              : null,
            textField('hintsDir', '提示语根目录（留空使用插件内置 sounds/hints）', '目录下每个子目录即一个语音池，可在此面板直接上传音频。'),
            h('div', { className: 'lv-row' },
              btn('save-dir', '保存目录', function () { commit('hintsDir', function (v) { return v; }); }, { primary: true }),
              btn('scan', '重新扫描目录', function () { action('scan', '正在扫描目录…', reload, '目录已重新扫描'); })
            ),
            h('div', { className: 'lv-hint lv-mono' }, '当前目录：' + data.hintsDir),
            h('div', { className: 'lv-sep' }),
            checkbox('randomHint', '随机抽取提示语', '关闭后按文件名顺序轮换；两种模式都避免连续重复同一条。'),
            checkbox('interruptReadOnHint', '新提示到来时打断全文朗读'),
            labelBlock('提示音量：' + (draftValues.volume || '0') + '%',
              h('input', {
                className: 'lv-slider',
                type: 'range', min: 0, max: 100, step: 1,
                value: draftValues.volume || '0',
                onChange: function (e) { setDrafts(Object.assign({}, draftValues, { volume: e.target.value })); },
                onPointerUp: function () { commitNumber('volume', 0, 100, false); },
                onKeyUp: function () { commitNumber('volume', 0, 100, false); },
                onBlur: function () { commitNumber('volume', 0, 100, false); }
              })
            )
          ),

          card('事件 → 语音池映射',
            h('span', { className: 'lv-hint' }, '选「不播报」即关闭该事件'),
            h('div', { className: 'lv-list' },
              eventKeys.map(function (key) {
                var currentPool = settings.eventMap[key] || '';
                return h('div', { className: 'lv-item', key: key },
                  h('span', { style: { minWidth: '118px', fontWeight: 600 } }, EVENT_LABELS[key] || key),
                  h('select', {
                    className: 'lv-select',
                    style: { width: 'auto', flex: '1 1 180px', maxWidth: '260px' },
                    value: currentPool,
                    onChange: function (e) {
                      var map = {};
                      map[key] = e.target.value;
                      persistPatch({ eventMap: map }, '已更新「' + (EVENT_LABELS[key] || key) + '」的语音池');
                    }
                  },
                    h('option', { value: '' }, '不播报'),
                    poolNames.map(function (name) {
                      return h('option', { key: name, value: name }, name + '（' + (data.pools[name] || []).length + ' 条）');
                    })
                  ),
                  btn('preview-' + key, '试听', function () {
                    action('preview-' + key, '正在随机试听…', function () { return postJson('/preview', { pool: currentPool }); }, function (r) {
                      return '试听 ' + currentPool + '/' + r.file;
                    });
                  }, { disabled: !currentPool || !(data.pools[currentPool] || []).length })
                );
              })
            )
          ),

          card('语音池文件管理',
            h('span', { className: 'lv-chip' }, totalClips + ' 条音频'),
            h('div', { className: 'lv-row' },
              h('input', {
                className: 'lv-input',
                style: { width: 'auto', flex: '1 1 190px' },
                placeholder: '输入新语音池名称，如 busy',
                value: poolName,
                onChange: function (e) { setPoolName(e.target.value); }
              }),
              h('input', {
                type: 'file',
                accept: '.wav,.mp3,.ogg,.m4a,.flac',
                disabled: !poolName.trim() || !!active,
                style: { fontSize: '12px' },
                onChange: function (e) {
                  var file = e.target.files && e.target.files[0];
                  uploadToPool(poolName.trim(), file);
                  e.target.value = '';
                }
              })
            ),
            poolNames.length === 0
              ? h('div', { className: 'lv-hint' }, '还没有语音池：输入池名上传音频，或用 IndexTTS 2.5 预合成后放到目录中。')
              : poolNames.map(function (name) {
                var files = data.pools[name] || [];
                return h('div', { className: 'lv-pool', key: name },
                  h('div', { className: 'lv-pool-head' },
                    h('div', { className: 'lv-row' },
                      h('span', { className: 'lv-pool-name' }, name),
                      h('span', { className: 'lv-chip' }, files.length + ' 条')
                    ),
                    h('div', { className: 'lv-row' },
                      btn('rand-' + name, '随机试听', function () {
                        action('rand-' + name, '正在随机试听 ' + name + '…', function () { return postJson('/preview', { pool: name }); }, function (r) {
                          return '已播放 ' + name + '/' + r.file;
                        });
                      }, { small: true, disabled: files.length === 0 }),
                      h('label', { className: 'lv-btn lv-btn-sm', style: { cursor: 'pointer' } },
                        '上传到此池',
                        h('input', {
                          type: 'file',
                          accept: '.wav,.mp3,.ogg,.m4a,.flac',
                          disabled: !!active,
                          style: { display: 'none' },
                          onChange: function (e) {
                            var file = e.target.files && e.target.files[0];
                            uploadToPool(name, file);
                            e.target.value = '';
                          }
                        })
                      )
                    )
                  ),
                  files.length
                    ? h('div', { className: 'lv-list' }, files.map(function (file) {
                      return h('div', { className: 'lv-item', key: file },
                        h('span', { className: 'lv-item-name lv-mono' }, file),
                        h('div', { className: 'lv-row' },
                          btn('pf-' + name + '-' + file, '试听', function () {
                            action('pf-' + name + '-' + file, '正在试听 ' + file + '…', function () {
                              return postJson('/preview', { pool: name, fileName: file });
                            }, '已试听 ' + name + '/' + file);
                          }, { small: true }),
                          btn('df-' + name + '-' + file, '删除', function () {
                            action('df-' + name + '-' + file, '正在删除 ' + file + '…', function () {
                              return postJson('/hints/delete', { pool: name, fileName: file });
                            }, '已删除 ' + name + '/' + file);
                          }, { small: true, danger: true })
                        )
                      );
                    }))
                    : h('div', { className: 'lv-hint' }, '空语音池，上传音频后会在对应事件触发时随机播放。')
                );
              })
          )
        ),

        activeTab === 'reader' && card('本地小模型服务（全文朗读）',
          h('span', { className: 'lv-chip ' + (reader.ok ? 'lv-on' : 'lv-off') }, reader.ok ? '服务已连接' : '服务未连接'),
          h('div', { className: 'lv-hint' },
            settings.readerProtocol === 'openai'
              ? ('OpenAI 兼容契约：POST ' + settings.readerTtsPath + ' 接收 { input, model, voice, speed, ...extra } 返回 audio/wav；音色列表来自 ' + (settings.readerVoicesPath || '（未配置）') + '。')
              : ('通用 HTTP 契约：GET ' + settings.readerHealthPath + ' 返回 { engine, model, voices }；POST ' + settings.readerTtsPath + ' 接收 { text, model, voice, speed, ...extra } 返回 audio/wav 或 JSON audioBase64。')
          ),
          checkbox('readerEnabled', '启用全文朗读通道'),
          labelBlock('接口协议',
            h('select', {
              className: 'lv-select',
              value: settings.readerProtocol || 'local',
              onChange: function (e) {
                persistPatch({ readerProtocol: e.target.value }, '接口协议已切换为 ' + (e.target.value === 'openai' ? 'OpenAI 兼容' : '本地 /tts 契约'));
              }
            },
              h('option', { value: 'local' }, '本地 /tts 契约（Kokoro / Piper 适配器）'),
              h('option', { value: 'openai' }, 'OpenAI 兼容 /v1/audio/speech（audio.cpp 等）')
            ),
            '切换协议时，合成与音色列表路径会跟着换成该协议的默认值；用「模型服务」里的预设启动会自动切换。'
          ),
          h('div', { className: 'lv-grid' },
            textField('readerHost', '服务主机'),
            numberField('readerPort', 1, 65535, true, '服务端口', '与本地模型服务监听端口一致'),
            textField('readerHealthPath', '健康检查路径'),
            textField('readerTtsPath', '合成接口路径'),
            textField('readerVoicesPath', '音色列表路径', '留空 = 不查询音色列表')
          ),
          h('div', { className: 'lv-row' },
            btn('health', '检测服务连接', function () {
              action('health', '正在检测本地模型服务…', function () { return postJson('/health', {}); }, function (r) {
                return r.reader && r.reader.ok
                  ? ('已连接 · ' + (r.reader.engine || 'local') + ' · 音色 ' + ((r.reader.voices || []).length) + ' 个')
                  : ('未连接：' + ((r.reader && r.reader.error) || 'unknown'));
              });
            }, { primary: true }),
            h('span', { className: 'lv-hint' },
              reader.ok
                ? ('引擎：' + (reader.engine || 'unknown') + ' · 模型：' + (reader.model || '未报告'))
                : '服务离线时短提示仍正常工作'
            )
          ),
          h('div', { className: 'lv-sep' }),
          h('div', { className: 'lv-grid' },
            textField('readerModel', '使用的本地模型标识', '留空由服务端决定；会随合成请求发送 model 字段'),
            labelBlock('预设音色', voices.length
              ? h('select', {
                className: 'lv-select',
                value: draftValues.readerVoice || '',
                onChange: function (e) {
                  setDrafts(Object.assign({}, draftValues, { readerVoice: e.target.value }));
                  persistPatch({ readerVoice: e.target.value }, '已切换音色：' + (e.target.value || '由服务端决定'));
                }
              },
                h('option', { value: '' }, '由服务端决定'),
                voices.map(function (v) { return h('option', { key: v.id, value: v.id }, v.label); })
              )
              : h('input', {
                className: 'lv-input',
                placeholder: '如 zf_001 / zh_CN-huayan-medium',
                value: draftValues.readerVoice || '',
                onChange: function (e) { setDrafts(Object.assign({}, draftValues, { readerVoice: e.target.value })); },
                onBlur: function () { commit('readerVoice', function (v) { return v; }); }
              }),
              '服务在线时自动列出可用音色；离线时可直接输入。'
            ),
            numberField('readerSpeed', 0.5, 2, false, '语速（0.5–2.0）'),
            numberField('readerVolume', 0, 1, false, '朗读音量（0–1）', '全文朗读独立音量，不影响提示音音量'),
            numberField('readerTimeoutMs', 1000, 300000, true, '单次合成超时（毫秒）'),
            numberField('maxChunkChars', 40, 200, true, '单段最多字数', '避开小模型音素长度上限'),
            numberField('readMaxChars', 100, 100000, true, '全文最多朗读字数')
          ),
          labelBlock('额外请求参数（JSON，合并进 /tts 请求体）',
            h('textarea', {
              className: 'lv-textarea',
              value: draftValues.readerParams || '{}',
              onChange: function (e) { setDrafts(Object.assign({}, draftValues, { readerParams: e.target.value })); },
              onBlur: function () {
                try {
                  var parsed = JSON.parse(draftValues.readerParams || '{}');
                  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('object');
                  persistPatch({ readerParams: parsed }, '额外请求参数已保存');
                } catch (err) {
                  notify('readerParams 须为合法 JSON 对象', 'error');
                }
              }
            })
          ),
          labelBlock('全文朗读触发方式',
            h('select', {
              className: 'lv-select',
              value: settings.readTrigger,
              onChange: function (e) { persistPatch({ readTrigger: e.target.value }, '全文朗读触发方式已更新'); }
            },
              h('option', { value: 'manual' }, '仅手动（设置页按钮 / 热键命令）'),
              h('option', { value: 'completed' }, '任务完成时自动朗读全文'),
              h('option', { value: 'off' }, '关闭朗读')
            )
          ),
          h('div', { className: 'lv-row' },
            btn('read', '朗读本轮全文', function () {
              action('read', '正在合成并朗读全文…', function () { return postJson('/read', {}); }, function (r) {
                return readResultText(r);
              });
            }, { primary: true, disabled: !reader.ok }),
            btn('stop', '停止播放', function () {
              action('stop', '正在停止…', function () { return postJson('/stop', {}); }, '已停止播放');
            })
          )
        ),

        activeTab === 'service' && card('引擎与模型（CosyVoice3）',
          h('span', { className: 'lv-chip ' + (engineReady ? 'lv-on' : 'lv-off') }, engineReady ? '已就绪' : '未安装'),
          h('div', { className: 'lv-hint' },
            'CosyVoice3 预设需要 audio.cpp 运行时（约 60 MB）和 CosyVoice3 Q8 模型（约 2.3 GB）。模型走国内镜像、可断点续传；运行时从 GitHub 下载，会自动使用系统代理。'
          ),
          h('div', { className: 'lv-row' },
            h('span', { className: 'lv-chip ' + (engine.runtime ? 'lv-on' : 'lv-off') }, '运行时 ' + (engine.runtime ? '已安装' : '未安装')),
            h('span', { className: 'lv-chip ' + (engine.model ? 'lv-on' : 'lv-off') }, '模型 ' + (engine.model ? '已安装' : '未安装')),
            h('span', { className: 'lv-chip lv-mono' }, data.modelsDir || '')
          ),
          download.status === 'running'
            ? h('div', { className: 'lv-field' },
              h('div', { className: 'lv-hint' },
                (download.message || '正在下载…') + ' · ' + formatBytes(download.received) + ' / ' + formatBytes(download.total) + '（' + downloadPercent + '%）'
              ),
              h('div', { className: 'lv-progress' }, h('div', { className: 'lv-progress-bar', style: { width: downloadPercent + '%' } }))
            )
            : null,
          (download.status === 'error' || download.status === 'stalled')
            ? h('div', { className: 'lv-hint' }, '下载未完成：' + (download.message || '进度已停止更新，可重新点下载继续'))
            : null,
          h('div', { className: 'lv-row' },
            btn('engine-fetch', engineReady ? '已安装' : '下载引擎与模型', function () {
              action('engine-fetch', '正在启动下载…', function () { return postJson('/engine/fetch', {}); }, function (r) {
                return r.already ? '下载已在进行中' : '已开始下载，进度会显示在这里';
              });
            }, { primary: true, disabled: engineReady || download.status === 'running' })
          )
        ),

        activeTab === 'service' && card('参考音色（零样本克隆）',
          h('span', { className: 'lv-chip' }, voiceLibrary.length + ' 个音色'),
          h('div', { className: 'lv-hint' },
            '上传一段 3–10 秒的清晰录音（16-bit WAV），并逐字填写录音里说的话；模型会克隆这个音色来朗读全文。音色名只能用字母、数字、中文、点和连字符。'
          ),
          voiceLibrary.length
            ? h('div', { className: 'lv-list' },
              voiceLibrary.map(function (v) {
                return h('div', { className: 'lv-item', key: v.name },
                  h('div', { className: 'lv-item-name' },
                    v.name,
                    v.transcript ? null : h('span', { className: 'lv-chip lv-off', style: { marginLeft: '8px' } }, '缺录音文本'),
                    h('div', { className: 'lv-hint' }, v.transcript || '未填写录音文本，模型无法使用这个音色')
                  ),
                  h('div', { className: 'lv-row' },
                    btn('voice-use-' + v.name, settings.readerVoice === v.name ? '当前音色' : '设为当前', function () {
                      persistPatch({ readerVoice: v.name }, '已切换音色：' + v.name);
                    }, { small: true, disabled: settings.readerVoice === v.name || !v.transcript }),
                    btn('voice-play-' + v.name, '试听', function () {
                      action('voice-play-' + v.name, '正在试听 ' + v.name + '…', function () {
                        return postJson('/voices/preview', { name: v.name });
                      }, '已播放 ' + v.name);
                    }, { small: true }),
                    btn('voice-del-' + v.name, '删除', function () {
                      if (!window.confirm('删除参考音色 ' + v.name + '？')) return;
                      action('voice-del-' + v.name, '正在删除 ' + v.name + '…', function () {
                        return postJson('/voices/delete', { name: v.name });
                      }, '已删除 ' + v.name);
                    }, { small: true, danger: true })
                  )
                );
              })
            )
            : h('div', { className: 'lv-hint' }, '还没有参考音色。'),
          labelBlock('新增音色',
            h('div', { className: 'lv-grid' },
              h('input', {
                className: 'lv-input',
                placeholder: '音色名（留空则用文件名）',
                value: voiceForm.name,
                onChange: function (e) { setVoiceForm(Object.assign({}, voiceForm, { name: e.target.value })); }
              }),
              h('input', {
                className: 'lv-input',
                placeholder: '录音里说的话（逐字）',
                value: voiceForm.transcript,
                onChange: function (e) { setVoiceForm(Object.assign({}, voiceForm, { transcript: e.target.value })); }
              })
            ),
            h('div', { className: 'lv-row' },
              h('input', {
                className: 'lv-input',
                type: 'file',
                accept: '.wav,audio/wav',
                disabled: !!active,
                onChange: function (e) {
                  var file = e.target.files && e.target.files[0];
                  e.target.value = '';
                  uploadVoice(file);
                }
              })
            ),
            '填写好名称与录音文本后选择 WAV 文件即自动上传。'
          )
        ),

        activeTab === 'service' && card('本地模型服务 · 一键启动',
          h('span', { className: 'lv-chip' }, (settings.launchProfiles || []).length + ' 个启动预设'),
          h('div', { className: 'lv-hint' },
            '每个预设定义 command / args / cwd / port / protocol / model / voice；${pluginDir}、${modelsDir}、${voicesDir} 会自动展开。点「启动并切换」会拉起服务，并把协议、端口、模型与音色写入当前配置。'),
          (data.services || []).length
            ? h('div', { className: 'lv-list' },
              data.services.map(function (s) {
                return h('div', { className: 'lv-svc' + (s.active ? ' lv-svc-active' : ''), key: s.id },
                  h('div', { className: 'lv-svc-head' },
                    h('span', { className: 'lv-svc-title' }, s.name),
                    h('span', { className: 'lv-chip ' + (s.healthy ? 'lv-on' : 'lv-off') }, s.healthy ? '服务在线' : '服务离线'),
                    s.running ? h('span', { className: 'lv-chip lv-on' }, '进程 PID ' + s.pid) : null,
                    s.active ? h('span', { className: 'lv-chip lv-on' }, '当前使用') : null,
                    h('span', { className: 'lv-chip lv-mono' }, ':' + s.port + (s.model ? ' · ' + s.model : '') + (s.voice ? ' · ' + s.voice : ''))
                  ),
                  h('div', { className: 'lv-row' },
                    btn('start-' + s.id, s.healthy ? '已在线' : '启动并切换', function () {
                      action('start-' + s.id, '正在启动 ' + s.name + '…', function () {
                        return postJson('/service/start', { id: s.id });
                      }, function (r) {
                        return r.already ? '服务已在运行，已切换配置：' + s.name : '已启动并切换：' + s.name;
                      });
                    }, { primary: true, small: true, disabled: s.running || s.healthy }),
                    btn('stop-' + s.id, '停止服务', function () {
                      action('stop-' + s.id, '正在停止 ' + s.name + '…', function () {
                        return postJson('/service/stop', { id: s.id });
                      }, function (r) {
                        if (r.stillListening) return '停止失败：端口 ' + s.port + ' 仍被占用';
                        return r.stopped ? '已停止：' + s.name : '服务本就未在运行';
                      });
                    }, { small: true, disabled: !(s.running || s.healthy) }),
                    btn('use-' + s.id, '仅切换配置', function () {
                      persistPatch(s.patch || { readerEnabled: true, readerPort: s.port, readerVoice: s.voice }, '已切换到 ' + s.name);
                    }, { small: true })
                  )
                );
              })
            )
            : h('div', { className: 'lv-hint' }, '暂无启动预设，可在下方 JSON 中新增。'),
          labelBlock('启动脚本配置（JSON 数组，离开输入框即保存）',
            h('textarea', {
              className: 'lv-textarea',
              style: { minHeight: '180px' },
              value: draftValues.launchProfiles || '[]',
              onChange: function (e) {
                setDrafts(Object.assign({}, draftValues, { launchProfiles: e.target.value }));
              },
              onBlur: function () {
                try {
                  var parsed = JSON.parse(draftValues.launchProfiles || '[]');
                  if (!Array.isArray(parsed)) throw new Error('array');
                  persistPatch({ launchProfiles: parsed }, '启动脚本配置已保存');
                } catch (err) {
                  notify('启动脚本配置须为合法 JSON 数组', 'error');
                }
              }
            }),
            '示例字段：id / name / command / args / cwd / port / protocol（local 或 openai）/ model / voice / requires / needsVoice / env。修改后点「刷新状态」可看到最新预设。'
          ),
          h('div', { className: 'lv-row' },
            btn('svc-reload', '刷新状态', function () {
              action('svc-reload', '正在刷新…', reload, '服务状态已刷新');
            }),
            btn('svc-preset', '恢复内置预设', function () {
              var preset = data.defaults && data.defaults.launchProfiles;
              if (preset) persistPatch({ launchProfiles: preset }, '已恢复内置启动预设');
            })
          )
        ),

        activeTab === 'advanced' && card('配置导入 / 导出 / 恢复默认',
          h('span', { className: 'lv-chip' }, 'local-voice.json'),
          h('div', { className: 'lv-hint' }, '设置保存在 DSH profile 的 local-voice.json；插件框架本身不绑定任何具体模型或音频目录。'),
          h('div', { className: 'lv-row' },
            btn('export', '导出配置 JSON', function () {
              var blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
              var url = URL.createObjectURL(blob);
              var a = document.createElement('a');
              a.href = url;
              a.download = 'local-voice-settings.json';
              a.click();
              URL.revokeObjectURL(url);
              notify('配置已导出为 local-voice-settings.json', 'ok');
            }, { primary: true }),
            h('label', { className: 'lv-btn', style: { cursor: 'pointer' } },
              '导入配置 JSON',
              h('input', {
                type: 'file', accept: '.json', style: { display: 'none' },
                onChange: function (e) {
                  var file = e.target.files && e.target.files[0];
                  if (!file) return;
                  var reader = new FileReader();
                  reader.onload = function () {
                    try {
                      var parsed = JSON.parse(String(reader.result));
                      action('import', '正在导入配置…', function () { return postJson('/settings', parsed); }, '配置已导入');
                    } catch (err) {
                      notify('导入失败：不是合法 JSON', 'error');
                    }
                  };
                  reader.readAsText(file);
                  e.target.value = '';
                }
              })
            ),
            btn('reset', '恢复默认设置', function () {
              if (typeof window !== 'undefined' && !window.confirm('确定恢复所有设置为默认值吗？')) return;
              action('reset', '正在恢复默认…', function () { return postJson('/reset', {}); }, '已恢复默认设置');
            }, { danger: true }),
            btn('reload-plugin', '热重载插件代码', function () {
              if (active) return;
              setBusy('reload-plugin');
              notify('正在热重载插件代码…', 'busy');
              postJson('/reload', {}).then(function () {
                notify('插件代码已热重载，正在刷新界面…', 'ok');
                setTimeout(function () {
                  if (typeof window !== 'undefined' && window.location) window.location.reload();
                }, 600);
              }).catch(function (error) {
                notify('热重载失败：' + friendlyError(error), 'error');
                setBusy('');
              });
            }, { small: true })
          ),
          h('div', { className: 'lv-sep' }),
          h('div', { className: 'lv-label' }, '最近播报日志'),
          h('pre', { className: 'lv-log' }, JSON.stringify(data.recent || [], null, 2))
        )
      );
    }

    var CHAT_STYLES = [
      '.lv-read-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;opacity:.62;cursor:pointer;vertical-align:middle;transition:background .15s,opacity .15s,color .15s}',
      '.lv-read-btn:hover{opacity:1;background:rgba(128,128,128,.16)}',
      '.lv-read-btn:focus-visible{outline:2px solid #2563eb;outline-offset:1px}',
      '.lv-read-btn.lv-read-busy{opacity:1;color:#2563eb}',
      '.lv-read-btn svg{display:block}'
    ].join('\n');

    /** Injected into the assistant message action bar (after copy, before usage). */
    function FullTextReadButton(props) {
      var sessionId = props && props.sessionId;
      var messageId = props && props.messageId;
      var busyState = useState(false);
      var busy = busyState[0];
      var setBusy = busyState[1];
      var noteState = useState('');
      var note = noteState[0];
      var setNote = noteState[1];

      function request(path, payload) {
        return fetch('/local-voice' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload || {})
        }).then(function (response) {
          return response.json().then(function (data) {
            if (!response.ok || !data.ok) throw new Error((data && data.error) || ('HTTP ' + response.status));
            return data;
          });
        });
      }

      function onClick() {
        if (busy) {
          request('/stop', {}).then(function () {
            setBusy(false);
            setNote('已停止播放');
          }).catch(function (error) { setNote('停止失败：' + error.message); });
          return;
        }
        setBusy(true);
        setNote('');
        var payload = {};
        if (messageId) payload.messageId = messageId;
        if (sessionId) payload.sessionId = sessionId;
        request('/read', payload).then(function (result) {
          setBusy(false);
          setNote(result.chunks ? '已朗读 ' + result.chunks + ' 段 / ' + result.chars + ' 字' : '播放结束');
        }).catch(function (error) {
          setBusy(false);
          setNote('朗读失败：' + error.message);
        });
      }

      var label = busy ? '停止朗读' : '朗读全文';
      return h('span', { className: 'lv-read-wrap', style: { display: 'inline-flex', alignItems: 'center' } },
        h('style', null, CHAT_STYLES),
        h('button', {
          type: 'button',
          className: 'lv-read-btn' + (busy ? ' lv-read-busy' : ''),
          'aria-label': label,
          'aria-busy': busy ? 'true' : undefined,
          title: note || (busy ? '停止朗读' : '朗读全文（本地小模型）'),
          onClick: onClick
        },
          busy
            ? h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'currentColor' },
              h('rect', { x: 5, y: 5, width: 14, height: 14, rx: 2 }))
            : h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
              h('path', { d: 'M11 5 6 9H2v6h4l5 4V5z' }),
              h('path', { d: 'M15.5 8.5a5 5 0 0 1 0 7' }),
              h('path', { d: 'M18.5 5.5a9 9 0 0 1 0 13' }))
        )
      );
    }

    function apply(ctx) {
      ctx.slots.inject('plugins.bundle.config', function () {
        return ctx.slots.register(
          { name: 'plugins.bundle.config', key: 'dsh-local-voice' },
          LocalVoiceSettings
        );
      });
      ctx.slots.inject('conversation.chat.assistant-actions', function () {
        return ctx.slots.register(
          {
            name: 'conversation.chat.assistant-actions',
            id: 'dsh-local-voice-read',
            order: 90
          },
          FullTextReadButton
        );
      });
    }

    exports.apply = apply;
    return module.exports;
  }
});
