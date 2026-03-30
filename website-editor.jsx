import { useState, useRef, useCallback, useEffect } from "react";

// ── Utility helpers ──────────────────────────────────────────────
const uid = () => Math.random().toString(36).slice(2, 10);

const parseHTML = (html, fileName) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  return { doc, fileName };
};

const flattenElements = (node, depth = 0, parentPath = "") => {
  const results = [];
  const children = Array.from(node.children || []);
  children.forEach((child, idx) => {
    const id = child.getAttribute("data-editor-id") || uid();
    child.setAttribute("data-editor-id", id);
    const path = parentPath ? `${parentPath}>${idx}` : `${idx}`;
    const tag = child.tagName.toLowerCase();
    const skip = ["script", "style", "link", "meta", "head", "html", "noscript"];
    if (!skip.includes(tag)) {
      results.push({ id, tag, depth, path, element: child });
      results.push(...flattenElements(child, depth + 1, path));
    }
  });
  return results;
};

// ── Font options ──────────────────────────────────────────────
const FONT_OPTIONS = [
  "inherit", "Georgia", "Times New Roman", "Garamond", "Palatino",
  "Helvetica", "Verdana", "Trebuchet MS", "Gill Sans", "Futura",
  "Franklin Gothic", "Courier New", "Monaco", "Lucida Console",
  "Impact", "Comic Sans MS", "Copperplate", "Papyrus", "Brush Script MT"
];

const FONT_WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"];

// ── Main App ──────────────────────────────────────────────────
export default function WebsiteEditor() {
  const [files, setFiles] = useState({});
  const [assets, setAssets] = useState({});
  const [activeFile, setActiveFile] = useState(null);
  const [selectedElement, setSelectedElement] = useState(null);
  const [hoveredElement, setHoveredElement] = useState(null);
  const [dragState, setDragState] = useState(null);
  const [resizeState, setResizeState] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [zoom, setZoom] = useState(100);
  const [showLayers, setShowLayers] = useState(true);
  const [showProps, setShowProps] = useState(true);
  const [editingText, setEditingText] = useState(null);
  const [searchLayers, setSearchLayers] = useState("");
  const [viewMode, setViewMode] = useState("desktop"); // desktop | tablet | mobile
  const [showCode, setShowCode] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const [notification, setNotification] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [tab, setTab] = useState("style"); // style | layout | text | advanced
  const iframeRef = useRef(null);
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);

  // ── Notifications ──────────────────────────────────────────
  const notify = useCallback((msg, type = "info") => {
    setNotification({ msg, type, id: uid() });
    setTimeout(() => setNotification(null), 2500);
  }, []);

  // ── History (undo/redo) ────────────────────────────────────
  const pushHistory = useCallback(() => {
    const snapshot = {};
    Object.entries(files).forEach(([name, data]) => {
      snapshot[name] = data.doc ? `<!DOCTYPE html>\n${data.doc.documentElement.outerHTML}` : data.content;
    });
    setHistory(prev => {
      const trimmed = prev.slice(0, historyIndex + 1);
      return [...trimmed, snapshot];
    });
    setHistoryIndex(prev => prev + 1);
  }, [files, historyIndex]);

  const undo = useCallback(() => {
    if (historyIndex <= 0) return;
    const newIdx = historyIndex - 1;
    const snapshot = history[newIdx];
    const restored = {};
    Object.entries(snapshot).forEach(([name, html]) => {
      if (name.endsWith(".html") || name.endsWith(".htm")) {
        const parsed = parseHTML(html, name);
        restored[name] = { ...parsed, content: html };
      } else {
        restored[name] = { fileName: name, content: html };
      }
    });
    setFiles(restored);
    setHistoryIndex(newIdx);
    notify("Undone", "info");
  }, [history, historyIndex, notify]);

  const redo = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const newIdx = historyIndex + 1;
    const snapshot = history[newIdx];
    const restored = {};
    Object.entries(snapshot).forEach(([name, html]) => {
      if (name.endsWith(".html") || name.endsWith(".htm")) {
        const parsed = parseHTML(html, name);
        restored[name] = { ...parsed, content: html };
      } else {
        restored[name] = { fileName: name, content: html };
      }
    });
    setFiles(restored);
    setHistoryIndex(newIdx);
    notify("Redone", "info");
  }, [history, historyIndex, notify]);

  // ── Keyboard shortcuts ─────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && e.shiftKey) { e.preventDefault(); redo(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "y") { e.preventDefault(); redo(); }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedElement && !editingText && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
          e.preventDefault();
          deleteElement(selectedElement);
        }
      }
      if (e.key === "Escape") { setSelectedElement(null); setEditingText(null); setContextMenu(null); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo, selectedElement, editingText]);

  // ── File upload handling ───────────────────────────────────
  const handleFolderUpload = useCallback(async (e) => {
    setUploading(true);
    const items = Array.from(e.target.files);
    const newFiles = {};
    const newAssets = {};

    for (const file of items) {
      const path = file.webkitRelativePath || file.name;
      const cleanPath = path.replace(/^[^/]+\//, ""); // remove root folder name

      if (file.type.startsWith("image/") || file.name.match(/\.(png|jpg|jpeg|gif|svg|webp|ico)$/i)) {
        const url = URL.createObjectURL(file);
        newAssets[cleanPath] = { url, file, type: file.type };
      } else if (file.name.match(/\.(html|htm)$/i)) {
        const text = await file.text();
        const parsed = parseHTML(text, cleanPath);
        newFiles[cleanPath] = { ...parsed, content: text, originalContent: text };
      } else if (file.name.match(/\.(css|js|json|txt|md|xml|svg)$/i)) {
        const text = await file.text();
        newFiles[cleanPath] = { fileName: cleanPath, content: text, originalContent: text };
      }
    }

    setFiles(newFiles);
    setAssets(newAssets);
    const htmlFiles = Object.keys(newFiles).filter(k => k.match(/\.(html|htm)$/i));
    const index = htmlFiles.find(f => f.toLowerCase().includes("index")) || htmlFiles[0];
    if (index) setActiveFile(index);
    setUploading(false);
    notify(`Loaded ${Object.keys(newFiles).length} files, ${Object.keys(newAssets).length} assets`, "success");

    // Initial history
    const snapshot = {};
    Object.entries(newFiles).forEach(([name, data]) => {
      snapshot[name] = data.content;
    });
    setHistory([snapshot]);
    setHistoryIndex(0);
  }, [notify]);

  // ── Render iframe ──────────────────────────────────────────
  const renderPreview = useCallback(() => {
    if (!activeFile || !files[activeFile]?.doc) return;
    const iframe = iframeRef.current;
    if (!iframe) return;

    const doc = files[activeFile].doc;
    let html = `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;

    // Replace asset references with blob URLs
    Object.entries(assets).forEach(([path, asset]) => {
      const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(src|href)=["']([./]*/?)?${escapedPath}["']`, "g");
      html = html.replace(regex, `$1="${asset.url}"`);
    });

    // Inject editor overlay script
    const editorScript = `
    <style>
      [data-editor-id]:hover { outline: 2px solid rgba(59,130,246,0.5) !important; outline-offset: 1px; cursor: pointer; }
      [data-editor-id].editor-selected { outline: 2px solid #3b82f6 !important; outline-offset: 1px; }
      [data-editor-id].editor-dragging { opacity: 0.5; }
      .editor-drop-indicator { height: 3px; background: #3b82f6; border-radius: 2px; margin: 2px 0; pointer-events: none; }
      .resize-handle { position: absolute; width: 8px; height: 8px; background: #3b82f6; border: 1.5px solid #fff; border-radius: 2px; z-index: 99999; cursor: nwse-resize; }
    </style>
    <script>
      let selectedId = null;
      let dragSrcEl = null;
      
      document.addEventListener('click', function(e) {
        const el = e.target.closest('[data-editor-id]');
        if (el) {
          e.preventDefault();
          e.stopPropagation();
          selectedId = el.getAttribute('data-editor-id');
          document.querySelectorAll('.editor-selected').forEach(s => s.classList.remove('editor-selected'));
          el.classList.add('editor-selected');
          
          const rect = el.getBoundingClientRect();
          const styles = window.getComputedStyle(el);
          window.parent.postMessage({
            type: 'element-selected',
            id: selectedId,
            tag: el.tagName.toLowerCase(),
            text: el.childNodes.length === 1 && el.childNodes[0].nodeType === 3 ? el.textContent : null,
            innerHTML: el.innerHTML,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            styles: {
              color: styles.color,
              backgroundColor: styles.backgroundColor,
              fontSize: styles.fontSize,
              fontFamily: styles.fontFamily,
              fontWeight: styles.fontWeight,
              lineHeight: styles.lineHeight,
              letterSpacing: styles.letterSpacing,
              textAlign: styles.textAlign,
              padding: styles.padding,
              paddingTop: styles.paddingTop,
              paddingRight: styles.paddingRight,
              paddingBottom: styles.paddingBottom,
              paddingLeft: styles.paddingLeft,
              margin: styles.margin,
              marginTop: styles.marginTop,
              marginRight: styles.marginRight,
              marginBottom: styles.marginBottom,
              marginLeft: styles.marginLeft,
              borderRadius: styles.borderRadius,
              border: styles.border,
              borderColor: styles.borderColor,
              borderWidth: styles.borderWidth,
              borderStyle: styles.borderStyle,
              boxShadow: styles.boxShadow,
              opacity: styles.opacity,
              display: styles.display,
              position: styles.position,
              width: styles.width,
              height: styles.height,
              maxWidth: styles.maxWidth,
              minHeight: styles.minHeight,
              overflow: styles.overflow,
              textDecoration: styles.textDecoration,
              textTransform: styles.textTransform,
              gap: styles.gap,
              flexDirection: styles.flexDirection,
              justifyContent: styles.justifyContent,
              alignItems: styles.alignItems,
              gridTemplateColumns: styles.gridTemplateColumns,
              backgroundImage: styles.backgroundImage,
              transform: styles.transform,
              transition: styles.transition,
              zIndex: styles.zIndex,
              cursor: styles.cursor,
              visibility: styles.visibility,
            },
            attributes: Array.from(el.attributes).reduce((a, attr) => { a[attr.name] = attr.value; return a; }, {})
          }, '*');
        }
      });

      document.addEventListener('dblclick', function(e) {
        const el = e.target.closest('[data-editor-id]');
        if (el) {
          e.preventDefault();
          window.parent.postMessage({ type: 'element-dblclick', id: el.getAttribute('data-editor-id'), text: el.textContent }, '*');
        }
      });

      document.addEventListener('contextmenu', function(e) {
        const el = e.target.closest('[data-editor-id]');
        if (el) {
          e.preventDefault();
          window.parent.postMessage({ type: 'element-contextmenu', id: el.getAttribute('data-editor-id'), x: e.clientX, y: e.clientY, tag: el.tagName.toLowerCase() }, '*');
        }
      });

      document.addEventListener('mouseover', function(e) {
        const el = e.target.closest('[data-editor-id]');
        if (el) {
          window.parent.postMessage({ type: 'element-hover', id: el.getAttribute('data-editor-id'), tag: el.tagName.toLowerCase() }, '*');
        }
      });

      // Drag and drop for reordering
      document.querySelectorAll('[data-editor-id]').forEach(el => {
        el.setAttribute('draggable', 'true');
        el.addEventListener('dragstart', function(e) {
          e.stopPropagation();
          dragSrcEl = this;
          this.classList.add('editor-dragging');
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', this.getAttribute('data-editor-id'));
        });
        el.addEventListener('dragover', function(e) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          this.style.borderTop = '3px solid #3b82f6';
        });
        el.addEventListener('dragleave', function(e) {
          this.style.borderTop = '';
        });
        el.addEventListener('drop', function(e) {
          e.preventDefault();
          e.stopPropagation();
          this.style.borderTop = '';
          if (dragSrcEl !== this) {
            const srcId = dragSrcEl.getAttribute('data-editor-id');
            const targetId = this.getAttribute('data-editor-id');
            window.parent.postMessage({ type: 'element-reorder', srcId, targetId }, '*');
          }
        });
        el.addEventListener('dragend', function() {
          this.classList.remove('editor-dragging');
          document.querySelectorAll('[data-editor-id]').forEach(e => e.style.borderTop = '');
        });
      });

      // Listen for parent commands
      window.addEventListener('message', function(e) {
        const data = e.data;
        if (!data || !data.type) return;
        
        if (data.type === 'apply-style') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.style[data.prop] = data.value; }
        }
        if (data.type === 'set-text') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.textContent = data.text; }
        }
        if (data.type === 'set-html') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.innerHTML = data.html; }
        }
        if (data.type === 'set-attribute') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.setAttribute(data.attr, data.value); }
        }
        if (data.type === 'remove-attribute') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.removeAttribute(data.attr); }
        }
        if (data.type === 'delete-element') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.remove(); }
        }
        if (data.type === 'duplicate-element') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) {
            const clone = el.cloneNode(true);
            clone.setAttribute('data-editor-id', data.newId);
            el.parentNode.insertBefore(clone, el.nextSibling);
          }
        }
        if (data.type === 'move-up') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el && el.previousElementSibling) { el.parentNode.insertBefore(el, el.previousElementSibling); }
        }
        if (data.type === 'move-down') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el && el.nextElementSibling) { el.parentNode.insertBefore(el.nextElementSibling, el); }
        }
        if (data.type === 'wrap-element') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) {
            const wrapper = document.createElement(data.wrapTag || 'div');
            wrapper.setAttribute('data-editor-id', data.newId);
            el.parentNode.insertBefore(wrapper, el);
            wrapper.appendChild(el);
          }
        }
        if (data.type === 'hide-element') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.style.display = el.style.display === 'none' ? '' : 'none'; }
        }
        if (data.type === 'get-html') {
          window.parent.postMessage({ type: 'full-html', html: document.documentElement.outerHTML }, '*');
        }
        if (data.type === 'reorder-element') {
          const src = document.querySelector('[data-editor-id="' + data.srcId + '"]');
          const target = document.querySelector('[data-editor-id="' + data.targetId + '"]');
          if (src && target && src !== target) {
            target.parentNode.insertBefore(src, target);
          }
        }
        if (data.type === 'replace-image') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el && el.tagName === 'IMG') { el.src = data.src; }
        }
        if (data.type === 'add-class') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.classList.add(data.className); }
        }
        if (data.type === 'remove-class') {
          const el = document.querySelector('[data-editor-id="' + data.id + '"]');
          if (el) { el.classList.remove(data.className); }
        }
      });
    <\/script>`;

    html = html.replace("</body>", `${editorScript}</body>`);

    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    iframe.src = url;
    return () => URL.revokeObjectURL(url);
  }, [activeFile, files, assets]);

  useEffect(() => { renderPreview(); }, [renderPreview]);

  // ── Listen for iframe messages ─────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      const data = e.data;
      if (!data?.type) return;

      if (data.type === "element-selected") {
        setSelectedElement(data);
        setContextMenu(null);
      }
      if (data.type === "element-hover") {
        setHoveredElement(data.id);
      }
      if (data.type === "element-dblclick") {
        setEditingText({ id: data.id, text: data.text });
      }
      if (data.type === "element-contextmenu") {
        setContextMenu({ id: data.id, x: data.x, y: data.y, tag: data.tag });
      }
      if (data.type === "element-reorder") {
        pushHistory();
        sendToIframe({ type: "reorder-element", srcId: data.srcId, targetId: data.targetId });
        notify("Element moved", "success");
        syncHTML();
      }
      if (data.type === "full-html") {
        // Sync back
        if (activeFile && files[activeFile]?.doc) {
          const newDoc = new DOMParser().parseFromString(data.html, "text/html");
          setFiles(prev => ({
            ...prev,
            [activeFile]: { ...prev[activeFile], doc: newDoc, content: `<!DOCTYPE html>\n${data.html}` }
          }));
        }
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [activeFile, files, pushHistory, notify]);

  // ── Send message to iframe ─────────────────────────────────
  const sendToIframe = useCallback((msg) => {
    iframeRef.current?.contentWindow?.postMessage(msg, "*");
  }, []);

  const syncHTML = useCallback(() => {
    setTimeout(() => sendToIframe({ type: "get-html" }), 100);
  }, [sendToIframe]);

  // ── Style editing ──────────────────────────────────────────
  const applyStyle = useCallback((prop, value) => {
    if (!selectedElement) return;
    pushHistory();
    sendToIframe({ type: "apply-style", id: selectedElement.id, prop, value });
    setSelectedElement(prev => prev ? { ...prev, styles: { ...prev.styles, [prop]: value } } : null);
    syncHTML();
  }, [selectedElement, pushHistory, sendToIframe, syncHTML]);

  // ── Element operations ─────────────────────────────────────
  const deleteElement = useCallback((el) => {
    const id = typeof el === "string" ? el : el?.id;
    if (!id) return;
    pushHistory();
    sendToIframe({ type: "delete-element", id });
    setSelectedElement(null);
    syncHTML();
    notify("Element deleted", "info");
  }, [pushHistory, sendToIframe, syncHTML, notify]);

  const duplicateElement = useCallback(() => {
    if (!selectedElement) return;
    pushHistory();
    const newId = uid();
    sendToIframe({ type: "duplicate-element", id: selectedElement.id, newId });
    syncHTML();
    notify("Element duplicated", "success");
  }, [selectedElement, pushHistory, sendToIframe, syncHTML, notify]);

  const moveElement = useCallback((direction) => {
    if (!selectedElement) return;
    pushHistory();
    sendToIframe({ type: direction === "up" ? "move-up" : "move-down", id: selectedElement.id });
    syncHTML();
  }, [selectedElement, pushHistory, sendToIframe, syncHTML]);

  const hideElement = useCallback(() => {
    if (!selectedElement) return;
    pushHistory();
    sendToIframe({ type: "hide-element", id: selectedElement.id });
    syncHTML();
    notify("Visibility toggled", "info");
  }, [selectedElement, pushHistory, sendToIframe, syncHTML, notify]);

  const setText = useCallback((text) => {
    if (!editingText) return;
    pushHistory();
    sendToIframe({ type: "set-text", id: editingText.id, text });
    setEditingText(prev => prev ? { ...prev, text } : null);
    syncHTML();
  }, [editingText, pushHistory, sendToIframe, syncHTML]);

  const setInnerHTML = useCallback((html) => {
    if (!selectedElement) return;
    pushHistory();
    sendToIframe({ type: "set-html", id: selectedElement.id, html });
    syncHTML();
  }, [selectedElement, pushHistory, sendToIframe, syncHTML]);

  const setAttribute = useCallback((attr, value) => {
    if (!selectedElement) return;
    pushHistory();
    sendToIframe({ type: "set-attribute", id: selectedElement.id, attr, value });
    syncHTML();
  }, [selectedElement, pushHistory, sendToIframe, syncHTML]);

  const replaceImage = useCallback(() => {
    imageInputRef.current?.click();
  }, []);

  const handleImageReplace = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file || !selectedElement) return;
    const url = URL.createObjectURL(file);
    pushHistory();
    sendToIframe({ type: "replace-image", id: selectedElement.id, src: url });
    syncHTML();
    notify("Image replaced", "success");
  }, [selectedElement, pushHistory, sendToIframe, syncHTML, notify]);

  // ── Export / Download ──────────────────────────────────────
  const exportProject = useCallback(async () => {
    // First sync HTML from iframe
    sendToIframe({ type: "get-html" });
    await new Promise(r => setTimeout(r, 300));

    // We'll create a simple download of all files
    const allFiles = {};
    Object.entries(files).forEach(([name, data]) => {
      let content = data.content;
      if (data.doc) {
        content = `<!DOCTYPE html>\n${data.doc.documentElement.outerHTML}`;
        // Clean editor attributes
        content = content.replace(/\s*data-editor-id="[^"]*"/g, "");
        content = content.replace(/\s*draggable="true"/g, "");
      }
      allFiles[name] = content;
    });

    // For single file, just download
    if (Object.keys(allFiles).length === 1) {
      const [name, content] = Object.entries(allFiles)[0];
      const blob = new Blob([content], { type: "text/html" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
    } else {
      // Download each file
      for (const [name, content] of Object.entries(allFiles)) {
        const blob = new Blob([content], { type: "text/plain" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        await new Promise(r => setTimeout(r, 100));
      }
    }
    notify("Project exported!", "success");
  }, [files, sendToIframe, notify]);

  // ── Delete page ────────────────────────────────────────────
  const deletePage = useCallback((fileName) => {
    if (!window.confirm(`Delete ${fileName}?`)) return;
    setFiles(prev => {
      const next = { ...prev };
      delete next[fileName];
      return next;
    });
    if (activeFile === fileName) {
      const remaining = Object.keys(files).filter(f => f !== fileName && f.match(/\.(html|htm)$/i));
      setActiveFile(remaining[0] || null);
    }
    notify(`${fileName} deleted`, "info");
  }, [activeFile, files, notify]);

  // ── Viewport sizes ─────────────────────────────────────────
  const viewportWidth = viewMode === "mobile" ? 390 : viewMode === "tablet" ? 768 : "100%";

  // ── Context menu actions ───────────────────────────────────
  const contextActions = contextMenu ? [
    { label: "Delete", icon: "🗑", action: () => { deleteElement(contextMenu.id); setContextMenu(null); } },
    { label: "Duplicate", icon: "⊕", action: () => { setSelectedElement({ id: contextMenu.id }); duplicateElement(); setContextMenu(null); } },
    { label: "Move Up", icon: "↑", action: () => { setSelectedElement({ id: contextMenu.id }); moveElement("up"); setContextMenu(null); } },
    { label: "Move Down", icon: "↓", action: () => { setSelectedElement({ id: contextMenu.id }); moveElement("down"); setContextMenu(null); } },
    { label: "Toggle Visibility", icon: "👁", action: () => { setSelectedElement({ id: contextMenu.id }); hideElement(); setContextMenu(null); } },
  ] : [];

  const htmlFiles = Object.keys(files).filter(k => k.match(/\.(html|htm)$/i));
  const cssFiles = Object.keys(files).filter(k => k.match(/\.css$/i));
  const jsFiles = Object.keys(files).filter(k => k.match(/\.js$/i));
  const otherFiles = Object.keys(files).filter(k => !k.match(/\.(html|htm|css|js)$/i));

  // ── No project loaded ──────────────────────────────────────
  if (Object.keys(files).length === 0) {
    return (
      <div style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: "#0a0a0a",
        fontFamily: "'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: "#fafafa",
        gap: 32,
      }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 48, fontWeight: 700, letterSpacing: "-0.03em", marginBottom: 8, background: "linear-gradient(135deg, #fff 0%, #999 100%)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
            Site Editor
          </div>
          <div style={{ fontSize: 16, color: "#666", fontWeight: 400, letterSpacing: "0.01em" }}>
            Visual drag-and-drop editor for any website
          </div>
        </div>
        <button
          onClick={() => fileInputRef.current?.click()}
          style={{
            padding: "16px 40px",
            fontSize: 15,
            fontWeight: 500,
            background: "#fff",
            color: "#0a0a0a",
            border: "none",
            borderRadius: 12,
            cursor: "pointer",
            letterSpacing: "0.01em",
            transition: "all 0.2s",
            fontFamily: "inherit",
          }}
          onMouseOver={e => { e.target.style.transform = "scale(1.03)"; e.target.style.boxShadow = "0 8px 32px rgba(255,255,255,0.1)"; }}
          onMouseOut={e => { e.target.style.transform = ""; e.target.style.boxShadow = ""; }}
        >
          Upload Website Folder
        </button>
        <div style={{ fontSize: 13, color: "#555", maxWidth: 360, textAlign: "center", lineHeight: 1.6 }}>
          Select a folder containing HTML, CSS, JS, and image files. All assets will be loaded and made editable.
        </div>
        <input ref={fileInputRef} type="file" webkitdirectory="" directory="" multiple style={{ display: "none" }} onChange={handleFolderUpload} />
        {uploading && <div style={{ color: "#888", fontSize: 14 }}>Loading project files...</div>}
      </div>
    );
  }

  // ── Editor UI ──────────────────────────────────────────────
  return (
    <div style={{
      height: "100vh",
      display: "flex",
      flexDirection: "column",
      background: "#111",
      fontFamily: "'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      color: "#e5e5e5",
      fontSize: 13,
      overflow: "hidden",
    }} onClick={() => setContextMenu(null)}>

      {/* ── Top Bar ─────────────────────────────────────────── */}
      <div style={{
        height: 48,
        background: "#1a1a1a",
        borderBottom: "1px solid #2a2a2a",
        display: "flex",
        alignItems: "center",
        padding: "0 12px",
        gap: 8,
        flexShrink: 0,
        zIndex: 100,
      }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginRight: 16, color: "#fff", letterSpacing: "-0.01em" }}>Site Editor</div>

        {/* Page tabs */}
        <div style={{ display: "flex", gap: 2, flex: 1, overflow: "auto", alignItems: "center" }}>
          {htmlFiles.map(f => (
            <div key={f} style={{
              padding: "6px 14px",
              borderRadius: 8,
              fontSize: 12,
              cursor: "pointer",
              background: activeFile === f ? "#333" : "transparent",
              color: activeFile === f ? "#fff" : "#888",
              fontWeight: activeFile === f ? 500 : 400,
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
              transition: "all 0.15s",
            }}
              onClick={() => { setActiveFile(f); setSelectedElement(null); }}
            >
              <span style={{ fontSize: 10 }}>◆</span>
              {f.replace(/\.(html|htm)$/i, "")}
              {htmlFiles.length > 1 && (
                <span style={{ fontSize: 10, color: "#555", cursor: "pointer" }}
                  onClick={(e) => { e.stopPropagation(); deletePage(f); }}
                  onMouseOver={e => e.target.style.color = "#f87171"}
                  onMouseOut={e => e.target.style.color = "#555"}
                >✕</span>
              )}
            </div>
          ))}
        </div>

        {/* Viewport toggles */}
        <div style={{ display: "flex", gap: 2, background: "#222", borderRadius: 8, padding: 2 }}>
          {[["desktop", "🖥"], ["tablet", "⊟"], ["mobile", "📱"]].map(([mode, icon]) => (
            <button key={mode} onClick={() => setViewMode(mode)} style={{
              padding: "4px 10px",
              background: viewMode === mode ? "#444" : "transparent",
              border: "none",
              borderRadius: 6,
              cursor: "pointer",
              fontSize: 12,
              color: viewMode === mode ? "#fff" : "#777",
            }}>{icon}</button>
          ))}
        </div>

        {/* Zoom */}
        <div style={{ display: "flex", gap: 4, alignItems: "center", marginLeft: 4 }}>
          <button onClick={() => setZoom(z => Math.max(25, z - 10))} style={toolbarBtn}>−</button>
          <span style={{ fontSize: 11, color: "#888", minWidth: 36, textAlign: "center" }}>{zoom}%</span>
          <button onClick={() => setZoom(z => Math.min(200, z + 10))} style={toolbarBtn}>+</button>
        </div>

        <div style={{ width: 1, height: 24, background: "#333", margin: "0 4px" }} />

        {/* Undo/Redo */}
        <button onClick={undo} style={toolbarBtn} title="Undo (⌘Z)">↶</button>
        <button onClick={redo} style={toolbarBtn} title="Redo (⌘⇧Z)">↷</button>

        <div style={{ width: 1, height: 24, background: "#333", margin: "0 4px" }} />

        <button onClick={() => setShowLayers(p => !p)} style={{ ...toolbarBtn, background: showLayers ? "#333" : undefined }}>☰</button>
        <button onClick={() => setShowCode(p => !p)} style={{ ...toolbarBtn, background: showCode ? "#333" : undefined }}>{"</>"}</button>

        <div style={{ width: 1, height: 24, background: "#333", margin: "0 4px" }} />

        <button onClick={exportProject} style={{
          padding: "6px 16px",
          background: "#fff",
          color: "#000",
          border: "none",
          borderRadius: 8,
          fontSize: 12,
          fontWeight: 600,
          cursor: "pointer",
          fontFamily: "inherit",
          transition: "all 0.15s",
        }}
          onMouseOver={e => e.target.style.opacity = "0.85"}
          onMouseOut={e => e.target.style.opacity = "1"}
        >Export</button>
      </div>

      {/* ── Main Area ───────────────────────────────────────── */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>

        {/* ── Left Panel: Layers ─────────────────────────────── */}
        {showLayers && (
          <div style={{
            width: 240,
            background: "#161616",
            borderRight: "1px solid #2a2a2a",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            flexShrink: 0,
          }}>
            <div style={{ padding: "10px 12px 8px", borderBottom: "1px solid #222" }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#999", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 8 }}>Layers</div>
              <input
                type="text"
                placeholder="Search elements..."
                value={searchLayers}
                onChange={e => setSearchLayers(e.target.value)}
                style={{ ...inputStyle, width: "100%", fontSize: 11, padding: "6px 10px" }}
              />
            </div>

            {/* File tree */}
            <div style={{ flex: 1, overflowY: "auto", padding: "4px 0" }}>
              {/* Pages section */}
              <div style={{ padding: "6px 12px", fontSize: 10, fontWeight: 600, color: "#666", textTransform: "uppercase", letterSpacing: "0.08em" }}>Pages</div>
              {htmlFiles.map(f => (
                <div key={f}
                  onClick={() => { setActiveFile(f); setSelectedElement(null); }}
                  style={{
                    padding: "5px 12px 5px 20px",
                    cursor: "pointer",
                    background: activeFile === f ? "#252525" : "transparent",
                    color: activeFile === f ? "#fff" : "#aaa",
                    fontSize: 12,
                    borderLeft: activeFile === f ? "2px solid #3b82f6" : "2px solid transparent",
                  }}
                >{f}</div>
              ))}

              {cssFiles.length > 0 && (
                <>
                  <div style={{ padding: "10px 12px 6px", fontSize: 10, fontWeight: 600, color: "#666", textTransform: "uppercase", letterSpacing: "0.08em" }}>Styles</div>
                  {cssFiles.map(f => (
                    <div key={f} onClick={() => { setActiveFile(f); setShowCode(true); }}
                      style={{ padding: "5px 12px 5px 20px", cursor: "pointer", color: "#aaa", fontSize: 12 }}
                    >{f}</div>
                  ))}
                </>
              )}

              {jsFiles.length > 0 && (
                <>
                  <div style={{ padding: "10px 12px 6px", fontSize: 10, fontWeight: 600, color: "#666", textTransform: "uppercase", letterSpacing: "0.08em" }}>Scripts</div>
                  {jsFiles.map(f => (
                    <div key={f} onClick={() => { setActiveFile(f); setShowCode(true); }}
                      style={{ padding: "5px 12px 5px 20px", cursor: "pointer", color: "#aaa", fontSize: 12 }}
                    >{f}</div>
                  ))}
                </>
              )}

              {Object.keys(assets).length > 0 && (
                <>
                  <div style={{ padding: "10px 12px 6px", fontSize: 10, fontWeight: 600, color: "#666", textTransform: "uppercase", letterSpacing: "0.08em" }}>Assets ({Object.keys(assets).length})</div>
                  {Object.entries(assets).map(([path, asset]) => (
                    <div key={path} style={{ padding: "3px 12px 3px 20px", color: "#777", fontSize: 11, display: "flex", alignItems: "center", gap: 6 }}>
                      <img src={asset.url} style={{ width: 16, height: 16, objectFit: "cover", borderRadius: 2 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{path.split("/").pop()}</span>
                    </div>
                  ))}
                </>
              )}

              {/* DOM tree for active HTML */}
              {activeFile && files[activeFile]?.doc && (
                <>
                  <div style={{ padding: "10px 12px 6px", fontSize: 10, fontWeight: 600, color: "#666", textTransform: "uppercase", letterSpacing: "0.08em" }}>Element Tree</div>
                  {flattenElements(files[activeFile].doc.body)
                    .filter(el => !searchLayers || el.tag.includes(searchLayers.toLowerCase()) || (el.element.textContent || "").toLowerCase().includes(searchLayers.toLowerCase()))
                    .slice(0, 200)
                    .map(el => (
                      <div key={el.id}
                        onClick={() => sendToIframe({ type: "apply-style", id: el.id, prop: "_click", value: "" }) || setSelectedElement({ id: el.id, tag: el.tag })}
                        style={{
                          padding: "3px 8px",
                          paddingLeft: 16 + el.depth * 14,
                          cursor: "pointer",
                          fontSize: 11,
                          color: selectedElement?.id === el.id ? "#3b82f6" : hoveredElement === el.id ? "#ccc" : "#888",
                          background: selectedElement?.id === el.id ? "#1e293b" : "transparent",
                          display: "flex",
                          gap: 4,
                          alignItems: "center",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                        }}
                      >
                        <span style={{ color: "#666", fontSize: 10 }}>{"<"}</span>
                        <span style={{ color: selectedElement?.id === el.id ? "#60a5fa" : "#ccc", fontWeight: 500 }}>{el.tag}</span>
                        {el.element.id && <span style={{ color: "#888", fontSize: 10 }}>#{el.element.id}</span>}
                        {el.element.className && typeof el.element.className === "string" && <span style={{ color: "#666", fontSize: 10 }}>.{el.element.className.split(" ")[0]}</span>}
                      </div>
                    ))
                  }
                </>
              )}
            </div>
          </div>
        )}

        {/* ── Center: Preview / Code ──────────────────────────── */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: "#0d0d0d" }}>
          {showCode ? (
            <div style={{ flex: 1, overflow: "auto", padding: 0 }}>
              <textarea
                value={files[activeFile]?.content || ""}
                onChange={e => {
                  pushHistory();
                  const val = e.target.value;
                  setFiles(prev => {
                    const updated = { ...prev };
                    if (activeFile.match(/\.(html|htm)$/i)) {
                      const parsed = parseHTML(val, activeFile);
                      updated[activeFile] = { ...parsed, content: val };
                    } else {
                      updated[activeFile] = { ...prev[activeFile], content: val };
                    }
                    return updated;
                  });
                }}
                style={{
                  width: "100%",
                  height: "100%",
                  background: "#0d0d0d",
                  color: "#d4d4d4",
                  border: "none",
                  padding: 16,
                  fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace",
                  fontSize: 13,
                  lineHeight: 1.6,
                  resize: "none",
                  outline: "none",
                  tabSize: 2,
                }}
                spellCheck={false}
              />
            </div>
          ) : (
            <div style={{
              flex: 1,
              display: "flex",
              justifyContent: "center",
              alignItems: viewMode !== "desktop" ? "flex-start" : "stretch",
              overflow: "auto",
              padding: viewMode !== "desktop" ? 24 : 0,
            }}>
              <div style={{
                width: viewportWidth,
                maxWidth: viewMode !== "desktop" ? viewportWidth : undefined,
                height: viewMode !== "desktop" ? "90vh" : "100%",
                transform: `scale(${zoom / 100})`,
                transformOrigin: viewMode !== "desktop" ? "top center" : "top left",
                border: viewMode !== "desktop" ? "1px solid #333" : "none",
                borderRadius: viewMode !== "desktop" ? 12 : 0,
                overflow: "hidden",
                boxShadow: viewMode !== "desktop" ? "0 0 60px rgba(0,0,0,0.5)" : "none",
                background: "#fff",
              }}>
                <iframe
                  ref={iframeRef}
                  style={{ width: "100%", height: "100%", border: "none" }}
                  title="Preview"
                  sandbox="allow-scripts allow-same-origin"
                />
              </div>
            </div>
          )}
        </div>

        {/* ── Right Panel: Properties ─────────────────────────── */}
        {showProps && selectedElement && !showCode && (
          <div style={{
            width: 280,
            background: "#161616",
            borderLeft: "1px solid #2a2a2a",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            flexShrink: 0,
          }}>
            {/* Element info */}
            <div style={{ padding: "10px 14px", borderBottom: "1px solid #222", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <span style={{ color: "#60a5fa", fontWeight: 600, fontSize: 13 }}>&lt;{selectedElement.tag}&gt;</span>
                {selectedElement.attributes?.id && <span style={{ color: "#777", fontSize: 11, marginLeft: 6 }}>#{selectedElement.attributes.id}</span>}
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button onClick={() => moveElement("up")} style={iconBtn} title="Move up">↑</button>
                <button onClick={() => moveElement("down")} style={iconBtn} title="Move down">↓</button>
                <button onClick={duplicateElement} style={iconBtn} title="Duplicate">⊕</button>
                <button onClick={hideElement} style={iconBtn} title="Toggle visibility">👁</button>
                <button onClick={() => deleteElement(selectedElement)} style={{ ...iconBtn, color: "#f87171" }} title="Delete">🗑</button>
              </div>
            </div>

            {/* Tabs */}
            <div style={{ display: "flex", borderBottom: "1px solid #222" }}>
              {["style", "layout", "text", "advanced"].map(t => (
                <button key={t} onClick={() => setTab(t)} style={{
                  flex: 1,
                  padding: "8px 0",
                  background: "none",
                  border: "none",
                  color: tab === t ? "#fff" : "#666",
                  fontSize: 11,
                  fontWeight: tab === t ? 600 : 400,
                  cursor: "pointer",
                  borderBottom: tab === t ? "2px solid #3b82f6" : "2px solid transparent",
                  textTransform: "capitalize",
                  fontFamily: "inherit",
                }}>{t}</button>
              ))}
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: "8px 14px" }}>

              {/* ── Style Tab ──────────────────────────────────── */}
              {tab === "style" && selectedElement.styles && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PropSection title="Colors">
                    <PropRow label="Text">
                      <ColorInput value={selectedElement.styles.color} onChange={v => applyStyle("color", v)} />
                    </PropRow>
                    <PropRow label="Background">
                      <ColorInput value={selectedElement.styles.backgroundColor} onChange={v => applyStyle("backgroundColor", v)} />
                    </PropRow>
                    <PropRow label="Border">
                      <ColorInput value={selectedElement.styles.borderColor} onChange={v => applyStyle("borderColor", v)} />
                    </PropRow>
                  </PropSection>

                  <PropSection title="Border & Radius">
                    <PropRow label="Width">
                      <input type="text" value={selectedElement.styles.borderWidth || ""} onChange={e => applyStyle("borderWidth", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Style">
                      <select value={selectedElement.styles.borderStyle || ""} onChange={e => applyStyle("borderStyle", e.target.value)} style={inputStyle}>
                        <option value="none">none</option><option value="solid">solid</option><option value="dashed">dashed</option><option value="dotted">dotted</option><option value="double">double</option>
                      </select>
                    </PropRow>
                    <PropRow label="Radius">
                      <input type="text" value={selectedElement.styles.borderRadius || ""} onChange={e => applyStyle("borderRadius", e.target.value)} style={inputStyle} placeholder="e.g. 8px" />
                    </PropRow>
                  </PropSection>

                  <PropSection title="Shadow & Effects">
                    <PropRow label="Shadow">
                      <input type="text" value={selectedElement.styles.boxShadow || ""} onChange={e => applyStyle("boxShadow", e.target.value)} style={inputStyle} placeholder="0 4px 12px rgba(0,0,0,0.1)" />
                    </PropRow>
                    <PropRow label="Opacity">
                      <input type="range" min="0" max="1" step="0.05" value={parseFloat(selectedElement.styles.opacity) || 1} onChange={e => applyStyle("opacity", e.target.value)} style={{ flex: 1 }} />
                      <span style={{ fontSize: 10, color: "#777", minWidth: 30 }}>{selectedElement.styles.opacity || "1"}</span>
                    </PropRow>
                  </PropSection>

                  <PropSection title="Background">
                    <PropRow label="Image">
                      <input type="text" value={selectedElement.styles.backgroundImage || ""} onChange={e => applyStyle("backgroundImage", e.target.value)} style={inputStyle} placeholder="url(...)" />
                    </PropRow>
                  </PropSection>

                  {selectedElement.tag === "img" && (
                    <PropSection title="Image">
                      <button onClick={replaceImage} style={{ ...toolbarBtn, width: "100%", padding: "8px", justifyContent: "center" }}>Replace Image</button>
                      <PropRow label="Alt">
                        <input type="text" value={selectedElement.attributes?.alt || ""} onChange={e => setAttribute("alt", e.target.value)} style={inputStyle} />
                      </PropRow>
                    </PropSection>
                  )}
                </div>
              )}

              {/* ── Layout Tab ─────────────────────────────────── */}
              {tab === "layout" && selectedElement.styles && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PropSection title="Dimensions">
                    <PropRow label="Width">
                      <input type="text" value={selectedElement.styles.width || ""} onChange={e => applyStyle("width", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Height">
                      <input type="text" value={selectedElement.styles.height || ""} onChange={e => applyStyle("height", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Max W">
                      <input type="text" value={selectedElement.styles.maxWidth || ""} onChange={e => applyStyle("maxWidth", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Min H">
                      <input type="text" value={selectedElement.styles.minHeight || ""} onChange={e => applyStyle("minHeight", e.target.value)} style={inputStyle} />
                    </PropRow>
                  </PropSection>

                  <PropSection title="Spacing">
                    <div style={{ fontSize: 10, color: "#888", marginBottom: 4 }}>Padding</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                      <input type="text" value={selectedElement.styles.paddingTop || ""} onChange={e => applyStyle("paddingTop", e.target.value)} style={inputStyle} placeholder="top" />
                      <input type="text" value={selectedElement.styles.paddingRight || ""} onChange={e => applyStyle("paddingRight", e.target.value)} style={inputStyle} placeholder="right" />
                      <input type="text" value={selectedElement.styles.paddingBottom || ""} onChange={e => applyStyle("paddingBottom", e.target.value)} style={inputStyle} placeholder="bottom" />
                      <input type="text" value={selectedElement.styles.paddingLeft || ""} onChange={e => applyStyle("paddingLeft", e.target.value)} style={inputStyle} placeholder="left" />
                    </div>
                    <div style={{ fontSize: 10, color: "#888", marginBottom: 4, marginTop: 8 }}>Margin</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                      <input type="text" value={selectedElement.styles.marginTop || ""} onChange={e => applyStyle("marginTop", e.target.value)} style={inputStyle} placeholder="top" />
                      <input type="text" value={selectedElement.styles.marginRight || ""} onChange={e => applyStyle("marginRight", e.target.value)} style={inputStyle} placeholder="right" />
                      <input type="text" value={selectedElement.styles.marginBottom || ""} onChange={e => applyStyle("marginBottom", e.target.value)} style={inputStyle} placeholder="bottom" />
                      <input type="text" value={selectedElement.styles.marginLeft || ""} onChange={e => applyStyle("marginLeft", e.target.value)} style={inputStyle} placeholder="left" />
                    </div>
                  </PropSection>

                  <PropSection title="Display">
                    <PropRow label="Display">
                      <select value={selectedElement.styles.display || ""} onChange={e => applyStyle("display", e.target.value)} style={inputStyle}>
                        {["block", "flex", "grid", "inline", "inline-block", "inline-flex", "none"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Position">
                      <select value={selectedElement.styles.position || ""} onChange={e => applyStyle("position", e.target.value)} style={inputStyle}>
                        {["static", "relative", "absolute", "fixed", "sticky"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Overflow">
                      <select value={selectedElement.styles.overflow || ""} onChange={e => applyStyle("overflow", e.target.value)} style={inputStyle}>
                        {["visible", "hidden", "scroll", "auto"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Z-Index">
                      <input type="text" value={selectedElement.styles.zIndex || ""} onChange={e => applyStyle("zIndex", e.target.value)} style={inputStyle} />
                    </PropRow>
                  </PropSection>

                  <PropSection title="Flexbox">
                    <PropRow label="Direction">
                      <select value={selectedElement.styles.flexDirection || ""} onChange={e => applyStyle("flexDirection", e.target.value)} style={inputStyle}>
                        {["row", "column", "row-reverse", "column-reverse"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Justify">
                      <select value={selectedElement.styles.justifyContent || ""} onChange={e => applyStyle("justifyContent", e.target.value)} style={inputStyle}>
                        {["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Align">
                      <select value={selectedElement.styles.alignItems || ""} onChange={e => applyStyle("alignItems", e.target.value)} style={inputStyle}>
                        {["stretch", "flex-start", "center", "flex-end", "baseline"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Gap">
                      <input type="text" value={selectedElement.styles.gap || ""} onChange={e => applyStyle("gap", e.target.value)} style={inputStyle} placeholder="e.g. 16px" />
                    </PropRow>
                  </PropSection>

                  <PropSection title="Grid">
                    <PropRow label="Columns">
                      <input type="text" value={selectedElement.styles.gridTemplateColumns || ""} onChange={e => applyStyle("gridTemplateColumns", e.target.value)} style={inputStyle} placeholder="1fr 1fr 1fr" />
                    </PropRow>
                  </PropSection>
                </div>
              )}

              {/* ── Text Tab ───────────────────────────────────── */}
              {tab === "text" && selectedElement.styles && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PropSection title="Typography">
                    <PropRow label="Font">
                      <select value={selectedElement.styles.fontFamily?.split(",")[0]?.replace(/['"]/g, "").trim() || ""} onChange={e => applyStyle("fontFamily", e.target.value)} style={inputStyle}>
                        {FONT_OPTIONS.map(f => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Custom Font">
                      <input type="text" value={selectedElement.styles.fontFamily || ""} onChange={e => applyStyle("fontFamily", e.target.value)} style={inputStyle} placeholder="Any font name" />
                    </PropRow>
                    <PropRow label="Size">
                      <input type="text" value={selectedElement.styles.fontSize || ""} onChange={e => applyStyle("fontSize", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Weight">
                      <select value={selectedElement.styles.fontWeight || ""} onChange={e => applyStyle("fontWeight", e.target.value)} style={inputStyle}>
                        {FONT_WEIGHTS.map(w => <option key={w} value={w}>{w}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Height">
                      <input type="text" value={selectedElement.styles.lineHeight || ""} onChange={e => applyStyle("lineHeight", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Spacing">
                      <input type="text" value={selectedElement.styles.letterSpacing || ""} onChange={e => applyStyle("letterSpacing", e.target.value)} style={inputStyle} />
                    </PropRow>
                    <PropRow label="Align">
                      <div style={{ display: "flex", gap: 2 }}>
                        {["left", "center", "right", "justify"].map(a => (
                          <button key={a} onClick={() => applyStyle("textAlign", a)} style={{
                            ...iconBtn,
                            background: selectedElement.styles.textAlign === a ? "#3b82f6" : undefined,
                            color: selectedElement.styles.textAlign === a ? "#fff" : undefined,
                            fontSize: 11,
                            flex: 1,
                          }}>{a[0].toUpperCase()}</button>
                        ))}
                      </div>
                    </PropRow>
                    <PropRow label="Decoration">
                      <select value={selectedElement.styles.textDecoration || ""} onChange={e => applyStyle("textDecoration", e.target.value)} style={inputStyle}>
                        {["none", "underline", "line-through", "overline"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                    <PropRow label="Transform">
                      <select value={selectedElement.styles.textTransform || ""} onChange={e => applyStyle("textTransform", e.target.value)} style={inputStyle}>
                        {["none", "uppercase", "lowercase", "capitalize"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                  </PropSection>

                  {selectedElement.text !== null && selectedElement.text !== undefined && (
                    <PropSection title="Edit Text Content">
                      <textarea
                        value={editingText?.id === selectedElement.id ? editingText.text : selectedElement.text}
                        onChange={e => {
                          setEditingText({ id: selectedElement.id, text: e.target.value });
                          setText(e.target.value);
                        }}
                        onFocus={() => setEditingText({ id: selectedElement.id, text: selectedElement.text })}
                        style={{ ...inputStyle, minHeight: 80, resize: "vertical", fontFamily: "inherit" }}
                      />
                    </PropSection>
                  )}

                  <PropSection title="Inner HTML">
                    <textarea
                      value={selectedElement.innerHTML || ""}
                      onChange={e => setInnerHTML(e.target.value)}
                      style={{ ...inputStyle, minHeight: 100, resize: "vertical", fontFamily: "'SF Mono', monospace", fontSize: 11 }}
                    />
                  </PropSection>
                </div>
              )}

              {/* ── Advanced Tab ───────────────────────────────── */}
              {tab === "advanced" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PropSection title="Transform">
                    <PropRow label="Transform">
                      <input type="text" value={selectedElement.styles?.transform || ""} onChange={e => applyStyle("transform", e.target.value)} style={inputStyle} placeholder="rotate(5deg)" />
                    </PropRow>
                    <PropRow label="Transition">
                      <input type="text" value={selectedElement.styles?.transition || ""} onChange={e => applyStyle("transition", e.target.value)} style={inputStyle} placeholder="all 0.3s ease" />
                    </PropRow>
                    <PropRow label="Cursor">
                      <select value={selectedElement.styles?.cursor || ""} onChange={e => applyStyle("cursor", e.target.value)} style={inputStyle}>
                        {["auto", "pointer", "default", "move", "text", "not-allowed", "grab", "crosshair"].map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </PropRow>
                  </PropSection>

                  <PropSection title="Attributes">
                    {selectedElement.attributes && Object.entries(selectedElement.attributes)
                      .filter(([k]) => k !== "data-editor-id" && k !== "draggable" && k !== "style")
                      .map(([key, val]) => (
                        <PropRow key={key} label={key}>
                          <input type="text" value={val} onChange={e => setAttribute(key, e.target.value)} style={inputStyle} />
                        </PropRow>
                      ))}
                  </PropSection>

                  <PropSection title="Classes">
                    <input type="text" value={selectedElement.attributes?.class || ""} onChange={e => setAttribute("class", e.target.value)} style={inputStyle} placeholder="space separated classes" />
                  </PropSection>

                  {selectedElement.tag === "a" && (
                    <PropSection title="Link">
                      <PropRow label="href">
                        <input type="text" value={selectedElement.attributes?.href || ""} onChange={e => setAttribute("href", e.target.value)} style={inputStyle} />
                      </PropRow>
                      <PropRow label="target">
                        <select value={selectedElement.attributes?.target || ""} onChange={e => setAttribute("target", e.target.value)} style={inputStyle}>
                          <option value="">default</option><option value="_blank">_blank</option><option value="_self">_self</option>
                        </select>
                      </PropRow>
                    </PropSection>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Context Menu ──────────────────────────────────────── */}
      {contextMenu && (
        <div style={{
          position: "fixed",
          left: contextMenu.x + 240,
          top: contextMenu.y + 48,
          background: "#222",
          border: "1px solid #333",
          borderRadius: 10,
          padding: 4,
          zIndex: 9999,
          minWidth: 160,
          boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
        }} onClick={e => e.stopPropagation()}>
          {contextActions.map((action, i) => (
            <div key={i}
              onClick={action.action}
              style={{
                padding: "8px 14px",
                cursor: "pointer",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 13,
                color: "#ddd",
              }}
              onMouseOver={e => e.currentTarget.style.background = "#333"}
              onMouseOut={e => e.currentTarget.style.background = "transparent"}
            >
              <span style={{ fontSize: 13 }}>{action.icon}</span>
              {action.label}
            </div>
          ))}
        </div>
      )}

      {/* ── Text Edit Modal ───────────────────────────────────── */}
      {editingText && !selectedElement && (
        <div style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.6)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 9999,
        }} onClick={() => setEditingText(null)}>
          <div style={{ background: "#1a1a1a", borderRadius: 16, padding: 24, width: 480, border: "1px solid #333" }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 12, color: "#fff" }}>Edit Text</div>
            <textarea
              value={editingText.text}
              onChange={e => {
                const newText = e.target.value;
                setEditingText(prev => ({ ...prev, text: newText }));
                setText(newText);
              }}
              style={{ ...inputStyle, width: "100%", minHeight: 120, resize: "vertical" }}
              autoFocus
            />
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button onClick={() => setEditingText(null)} style={{ ...toolbarBtn, padding: "8px 20px", background: "#3b82f6", color: "#fff" }}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Notification ──────────────────────────────────────── */}
      {notification && (
        <div style={{
          position: "fixed",
          bottom: 20,
          left: "50%",
          transform: "translateX(-50%)",
          background: notification.type === "success" ? "#166534" : notification.type === "error" ? "#991b1b" : "#1e3a5f",
          color: "#fff",
          padding: "10px 24px",
          borderRadius: 10,
          fontSize: 13,
          fontWeight: 500,
          zIndex: 10000,
          boxShadow: "0 4px 20px rgba(0,0,0,0.4)",
          animation: "fadeInUp 0.25s ease",
        }}>{notification.msg}</div>
      )}

      {/* Hidden inputs */}
      <input ref={fileInputRef} type="file" webkitdirectory="" directory="" multiple style={{ display: "none" }} onChange={handleFolderUpload} />
      <input ref={imageInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleImageReplace} />

      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translate(-50%, 10px); }
          to { opacity: 1; transform: translate(-50%, 0); }
        }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
        ::-webkit-scrollbar-thumb:hover { background: #555; }
        input[type="range"] { -webkit-appearance: none; height: 3px; background: #333; border-radius: 2px; outline: none; }
        input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; background: #fff; border-radius: 50%; cursor: pointer; }
      `}</style>
    </div>
  );
}

// ── Sub-components ──────────────────────────────────────────────
function PropSection({ title, children }) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <div onClick={() => setOpen(p => !p)} style={{
        fontSize: 10,
        fontWeight: 600,
        color: "#888",
        textTransform: "uppercase",
        letterSpacing: "0.06em",
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        gap: 6,
        marginBottom: open ? 8 : 0,
        userSelect: "none",
      }}>
        <span style={{ fontSize: 8, transform: open ? "rotate(90deg)" : "rotate(0deg)", transition: "0.15s" }}>▶</span>
        {title}
      </div>
      {open && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>{children}</div>}
    </div>
  );
}

function PropRow({ label, children }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: 11, color: "#777", minWidth: 52, flexShrink: 0 }}>{label}</span>
      <div style={{ flex: 1, display: "flex", gap: 4, alignItems: "center" }}>{children}</div>
    </div>
  );
}

function ColorInput({ value, onChange }) {
  const [text, setText] = useState(value || "");
  useEffect(() => { setText(value || ""); }, [value]);
  return (
    <div style={{ display: "flex", gap: 4, flex: 1, alignItems: "center" }}>
      <input type="color" value={rgbToHex(value) || "#000000"} onChange={e => { onChange(e.target.value); setText(e.target.value); }}
        style={{ width: 24, height: 24, border: "1px solid #444", borderRadius: 4, cursor: "pointer", background: "none", padding: 0 }} />
      <input type="text" value={text} onChange={e => { setText(e.target.value); onChange(e.target.value); }}
        style={{ ...inputStyle, flex: 1, fontSize: 11 }} />
    </div>
  );
}

function rgbToHex(rgb) {
  if (!rgb || rgb === "transparent" || rgb === "rgba(0, 0, 0, 0)") return "#000000";
  if (rgb.startsWith("#")) return rgb;
  const match = rgb.match(/\d+/g);
  if (!match || match.length < 3) return "#000000";
  return "#" + match.slice(0, 3).map(x => parseInt(x).toString(16).padStart(2, "0")).join("");
}

// ── Shared styles ──────────────────────────────────────────────
const inputStyle = {
  background: "#222",
  border: "1px solid #333",
  borderRadius: 6,
  color: "#ddd",
  padding: "5px 8px",
  fontSize: 12,
  outline: "none",
  fontFamily: "'SF Pro Text', -apple-system, sans-serif",
  width: "100%",
  boxSizing: "border-box",
};

const toolbarBtn = {
  padding: "4px 8px",
  background: "#252525",
  border: "1px solid #333",
  borderRadius: 6,
  color: "#ccc",
  cursor: "pointer",
  fontSize: 13,
  fontFamily: "inherit",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const iconBtn = {
  padding: "3px 6px",
  background: "#252525",
  border: "1px solid #333",
  borderRadius: 5,
  color: "#aaa",
  cursor: "pointer",
  fontSize: 11,
  fontFamily: "inherit",
};
