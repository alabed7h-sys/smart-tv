import { useState } from 'react';
import { FileUp, KeyRound, Link2, Loader2, X } from 'lucide-react';
import type { IptvAccount, IptvGroup, TvChannel } from '../types/tv';

interface IptvAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAccountAdded: (account: IptvAccount) => Promise<void> | void;
}

type ImportTab = 'm3u_url' | 'xtream' | 'file';

export function IptvAccountModal({ isOpen, onClose, onAccountAdded }: IptvAccountModalProps) {
  const [tab, setTab] = useState<ImportTab>('m3u_url');
  const [accountName, setAccountName] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [fileName, setFileName] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const resetForm = () => {
    setAccountName('');
    setM3uUrl('');
    setServerUrl('');
    setUsername('');
    setPassword('');
    setFileContent('');
    setFileName('');
    setError(null);
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('حجم الملف يتجاوز الحد الأقصى المسموح به (20 ميجابايت).');
      return;
    }
    try {
      const text = await file.text();
      setFileContent(text);
      setFileName(file.name);
      if (!accountName.trim()) {
        setAccountName(file.name.replace(/\.(m3u8?|txt)$/i, ''));
      }
      setError(null);
    } catch {
      setError('تعذر قراءة الملف المختار.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let targetUrl = '';
    let contentPayload = '';
    let resolvedName = accountName.trim();
    let sourceType: IptvAccount['sourceType'] = 'm3u_url';

    if (tab === 'm3u_url') {
      targetUrl = m3uUrl.trim();
      if (!targetUrl) {
        setError('يرجى لصق رابط قائمة M3U / M3U8.');
        return;
      }
      if (!resolvedName) {
        try {
          resolvedName = new URL(targetUrl).hostname;
        } catch {
          resolvedName = 'اشتراك IPTV';
        }
      }
      sourceType = 'm3u_url';
    } else if (tab === 'xtream') {
      const cleanServer = serverUrl.trim().replace(/\/+$/, '');
      const cleanUser = username.trim();
      const cleanPass = password.trim();
      if (!cleanServer || !cleanUser || !cleanPass) {
        setError('يرجى إدخال رابط السيرفر واسم المستخدم وكلمة المرور.');
        return;
      }
      const base = /^https?:\/\//i.test(cleanServer) ? cleanServer : `http://${cleanServer}`;
      const urlObj = new URL(`${base}/get.php`);
      urlObj.searchParams.set('username', cleanUser);
      urlObj.searchParams.set('password', cleanPass);
      urlObj.searchParams.set('type', 'm3u_plus');
      urlObj.searchParams.set('output', 'm3u8');
      targetUrl = urlObj.toString();
      if (!resolvedName) {
        resolvedName = `${cleanUser} (${urlObj.hostname})`;
      }
      sourceType = 'xtream';
    } else {
      if (!fileContent) {
        setError('يرجى اختيار ملف M3U أو M3U8 من جهازك.');
        return;
      }
      contentPayload = fileContent;
      if (!resolvedName) {
        resolvedName = fileName || 'قائمة محلية';
      }
      sourceType = 'm3u_text';
    }

    setLoading(true);
    try {
      const res = await fetch('/api/iptv/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          contentPayload
            ? { content: contentPayload }
            : { url: targetUrl },
        ),
      });

      const data = (await res.json()) as {
        error?: string;
        accountId?: string;
        channels?: TvChannel[];
        groups?: IptvGroup[];
      };

      if (!res.ok || !data.channels || !data.groups || !data.accountId) {
        throw new Error(data.error || 'تعذر استيراد اشتراك IPTV.');
      }

      const newAccount: IptvAccount = {
        id: data.accountId,
        name: resolvedName,
        sourceType,
        m3uUrl: targetUrl || undefined,
        serverUrl: tab === 'xtream' ? serverUrl.trim() : undefined,
        username: tab === 'xtream' ? username.trim() : undefined,
        updatedAt: new Date().toISOString(),
        channels: data.channels,
        groups: data.groups,
      };

      await onAccountAdded(newAccount);
      resetForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء إضافة الاشتراك.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="iptv-modal-title"
    >
      <div className="w-full max-w-lg bg-[#11151C] border border-white/[0.1] rounded-2xl overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div>
            <h2 id="iptv-modal-title" className="font-display text-base font-bold text-white">
              إضافة اشتراك IPTV
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              يتم حفظ الاشتراك محلياً في متصفحك فقط ولا تتم مشاركة بياناتك.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Method Tabs */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#090B0F] border border-white/[0.08] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setTab('m3u_url');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'm3u_url'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">رابط M3U</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('xtream');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'xtream'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Xtream Codes</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('file');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'file'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileUp className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">ملف M3U</span>
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              اسم الاشتراك (اختياري)
            </label>
            <input
              type="text"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="مثال: اشتراكي الرئيسي"
              className="w-full bg-[#090B0F] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          {tab === 'm3u_url' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                رابط قائمة التشغيل (M3U / M3U8)
              </label>
              <input
                type="url"
                dir="ltr"
                value={m3uUrl}
                onChange={(e) => setM3uUrl(e.target.value)}
                placeholder="http://example.com/get.php?username=...&password=...&type=m3u8"
                className="w-full bg-[#090B0F] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70 text-left"
              />
            </div>
          )}

          {tab === 'xtream' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  رابط السيرفر (Host / URL)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://example.com:8080"
                  className="w-full bg-[#090B0F] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70 text-left"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    اسم المستخدم
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    className="w-full bg-[#090B0F] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70 text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    كلمة المرور
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-[#090B0F] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70 text-left"
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'file' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                اختر ملف قائمة قنوات (.m3u أو .m3u8)
              </label>
              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-white/[0.18] hover:border-amber-500/60 bg-[#090B0F] rounded-xl p-6 cursor-pointer transition-colors">
                <FileUp className="w-6 h-6 text-amber-400" />
                <span className="text-xs text-slate-300">
                  {fileName ? `تم اختيار: ${fileName}` : 'اضغط هنا لاختيار الملف من جهازك'}
                </span>
                <input
                  type="file"
                  accept=".m3u,.m3u8,text/plain"
                  onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 rounded-lg border border-white/[0.1] text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.05] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{loading ? 'جاري استيراد القنوات...' : 'إضافة وتشغيل الاشتراك'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
