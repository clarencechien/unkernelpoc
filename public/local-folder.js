// Back a guest 9p export with the directory the user granted to this tab.
const fail = (code, message) => Object.assign(new Error(message || code), { code });
const codes = {
  NotFoundError: 'ENOENT',
  NotAllowedError: 'EACCES',
  SecurityError: 'EACCES',
  InvalidModificationError: 'ENOTEMPTY',
  NoModificationAllowedError: 'EBUSY',
  QuotaExceededError: 'ENOSPC',
  NotSupportedError: 'EOPNOTSUPP',
};
function parts(path) {
  if (path === '/') return [];
  if (
    !path.startsWith('/') ||
    path
      .slice(1)
      .split('/')
      .some((p) => !p || p === '.' || p === '..' || p.includes('\0'))
  )
    throw fail('EINVAL');
  return path.slice(1).split('/');
}
export function localFolder(directory) {
  const opened = new Map(),
    modes = new Map();
  let queue = Promise.resolve();
  // One native writer per operation. Closing it commits the replacement before Linux sees success.
  const serial =
    (fn) =>
    (...args) => {
      const result = queue
        .then(() => fn(...args))
        .catch((e) => {
          if (codes[e.name]) throw fail(codes[e.name], e.message);
          throw e;
        });
      queue = result.catch(() => {});
      return result;
    };
  async function parent(path, create = false) {
    const segments = parts(path);
    if (!segments.length) throw fail('EBUSY');
    const name = segments.pop();
    let dir = directory;
    for (const p of segments) {
      try {
        dir = await dir.getDirectoryHandle(p, { create });
      } catch (e) {
        if (e.name === 'TypeMismatchError') throw fail('ENOTDIR');
        throw e;
      }
    }
    return [dir, name];
  }
  async function lookup(path) {
    if (path === '/') return directory;
    const [dir, name] = await parent(path);
    try {
      return await dir.getFileHandle(name);
    } catch (e) {
      if (e.name !== 'TypeMismatchError') throw e;
      return dir.getDirectoryHandle(name);
    }
  }
  async function exists(path) {
    try {
      return await lookup(path);
    } catch (e) {
      if (e.name === 'NotFoundError') return null;
      throw e;
    }
  }
  async function commit(handle, operation, keepExistingData = false) {
    const out = await handle.createWritable({ keepExistingData });
    try {
      await operation(out);
      await out.close();
    } catch (e) {
      await out.abort().catch(() => {});
      throw e;
    }
  }
  const blobOf = (s) => s.blob ?? s.handle.getFile();
  async function attr(handle, path, blob) {
    const dir = handle.kind === 'directory';
    const file = dir ? null : blob || (await handle.getFile());
    return {
      type: dir ? 'dir' : 'file',
      mode: modes.get(path) ?? (dir ? 0o755 : 0o644),
      size: file?.size || 0,
      mtimeMs: file?.lastModified || 0,
      version: 0,
    };
  }
  async function resize(s, size) {
    if (s.blob) {
      const old = s.blob;
      s.blob = new Blob([old.slice(0, size), new Uint8Array(Math.max(0, size - old.size))]);
    } else await commit(s.handle, (out) => out.truncate(size), true);
  }
  async function set(s, options) {
    if (options.size !== undefined) {
      if (s.handle.kind === 'directory') throw fail('EISDIR');
      await resize(s, options.size);
    }
    if (options.mode !== undefined && s.path) modes.set(s.path, options.mode & 0o7777);
  }
  function descriptor(path, handle, writable) {
    const s = opened.get(path) || { path, handle, count: 0 };
    opened.set(path, s);
    s.count++;
    return {
      read: serial(
        async (offset, length) =>
          new Uint8Array(await (await blobOf(s)).slice(offset, offset + length).arrayBuffer()),
      ),
      write: writable
        ? serial(async (offset, data) => {
            if (s.blob) {
              const b = s.blob;
              s.blob = new Blob([
                b.slice(0, offset),
                new Uint8Array(Math.max(0, offset - b.size)),
                data,
                b.slice(offset + data.byteLength),
              ]);
            } else
              await commit(
                s.handle,
                (out) => out.write({ type: 'write', position: offset, data }),
                true,
              );
            return data.byteLength;
          })
        : undefined,
      getattr: serial(() => attr(s.handle, s.path, s.blob)),
      setattr: serial((o) => set(s, o)),
      close: serial(() => {
        if (!--s.count && s.path) opened.delete(s.path);
      }),
    };
  }
  // Keep unlinked open descriptors readable, even if the backing OS invalidates its File snapshot.
  async function snapshot(path) {
    const s = opened.get(path);
    return s && new Blob([await (await blobOf(s)).arrayBuffer()]);
  }
  function detach(path, blob) {
    const s = opened.get(path);
    if (s) {
      s.path = null;
      s.blob = blob;
      opened.delete(path);
    }
    modes.delete(path);
  }
  async function create(path, mode, directoryEntry) {
    if (await exists(path)) throw fail('EEXIST');
    const [dir, name] = await parent(path);
    const handle = directoryEntry
      ? await dir.getDirectoryHandle(name, { create: true })
      : await dir.getFileHandle(name, { create: true });
    modes.set(path, mode & 0o7777);
    if (!directoryEntry) return descriptor(path, handle, true);
  }
  return {
    getattr: serial(async (path) => attr(await lookup(path), path)),
    readdir: serial(async (path) => {
      const h = await lookup(path);
      if (h.kind !== 'directory') throw fail('ENOTDIR');
      const entries = [];
      for await (const item of h.values())
        entries.push({ name: item.name, type: item.kind === 'file' ? 'file' : 'dir' });
      return entries;
    }),
    open: serial(async (path, flags) => {
      const h = await lookup(path);
      if (h.kind !== 'file') throw fail('EISDIR');
      if (flags.truncate) await commit(h, async () => {});
      return descriptor(path, h, flags.write);
    }),
    create: serial((path, mode) => create(path, mode, false)),
    mkdir: serial((path, mode) => create(path, mode, true)),
    setattr: serial(async (path, o) => set({ path, handle: await lookup(path) }, o)),
    remove: serial(async (path, directoryEntry) => {
      const h = await lookup(path);
      if (directoryEntry !== (h.kind === 'directory'))
        throw fail(directoryEntry ? 'ENOTDIR' : 'EISDIR');
      const [dir, name] = await parent(path);
      const blob = await snapshot(path);
      await dir.removeEntry(name);
      detach(path, blob);
    }),
    rename: serial(async (from, to) => {
      const src = await lookup(from);
      if (from === to) return;
      const [a, oldName] = await parent(from),
        [b, name] = await parent(to);
      const dest = await exists(to);
      if (dest && dest.kind !== src.kind)
        throw fail(dest.kind === 'directory' ? 'EISDIR' : 'ENOTDIR');
      const blob = await snapshot(to);
      let moved = false;
      if (src.move) {
        try {
          await src.move(b, name);
          moved = true;
        } catch (e) {
          if (!['NotSupportedError', 'InvalidStateError'].includes(e.name)) throw e;
        }
      }
      if (!moved) {
        if (src.kind !== 'file') throw fail('EOPNOTSUPP', '此瀏覽器無法移動本機目錄。');
        const file = await src.getFile();
        const target = dest || (await b.getFileHandle(name, { create: true }));
        try {
          await file.stream().pipeTo(await target.createWritable());
        } catch (e) {
          if (!dest) await b.removeEntry(name).catch(() => {});
          throw e;
        }
        await a.removeEntry(oldName);
      }
      detach(to, blob);
      for (const [path, mode] of [...modes])
        if (path === from || path.startsWith(from + '/')) {
          modes.delete(path);
          modes.set(to + path.slice(from.length), mode);
        }
      for (const [path, s] of [...opened])
        if (path === from || path.startsWith(from + '/')) {
          opened.delete(path);
          s.path = to + path.slice(from.length);
          s.handle = await lookup(s.path);
          opened.set(s.path, s);
        }
    }),
    // The editor commits a complete UTF-8 document with a single native writer.
    saveText: serial(async (path, text, fresh) => {
      const [dir, name] = await parent(path, true);
      if (fresh && (await exists(path))) throw fail('EEXIST', '同名檔案已存在。');
      const h = await dir.getFileHandle(name, { create: fresh });
      await commit(h, (out) => out.write(text));
    }),
    readText: serial(async (path) => {
      const h = await lookup(path);
      if (h.kind !== 'file') throw fail('EISDIR');
      const f = await h.getFile();
      if (f.size > 2 * 1024 * 1024) throw fail('EFBIG', '編輯器只支援 2 MiB 以內的文字檔。');
      return new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
    }),
  };
}
