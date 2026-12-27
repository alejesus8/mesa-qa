export const ESTILOS_SHADOW = `
  :host, * {
    box-sizing: border-box;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  .pildora {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483640;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 999px;
    background: rgba(17, 24, 39, 0.92);
    color: #f9fafb;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(10px);
    font-size: 12px;
    user-select: none;
  }
  .punto {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #6b7280;
    flex-shrink: 0;
  }
  .punto.ok { background: #10b981; }
  .punto.rec {
    background: #f43f5e;
    box-shadow: 0 0 0 4px rgba(244, 63, 94, 0.25);
    animation: pulso 1.3s ease-in-out infinite;
  }
  @keyframes pulso {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.18); opacity: 0.7; }
  }
  .btn-pildora {
    border: 0;
    background: rgba(255, 255, 255, 0.08);
    color: #f3f4f6;
    border-radius: 999px;
    padding: 5px 9px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .btn-pildora:hover { background: rgba(255, 255, 255, 0.18); }
  .btn-pildora.activo { background: #e11d48; color: #fff; }
  .etiqueta-proyecto {
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #d1d5db;
    font-weight: 600;
    cursor: grab;
    padding: 0 2px;
  }
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483645;
    background: rgba(9, 13, 22, 0.94);
    color: #f9fafb;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .barra {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 14px;
    background: #111827;
    border-bottom: 1px solid #1f2937;
    font-size: 12px;
  }
  .grupo {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .btn {
    border: 1px solid #374151;
    background: #1f2937;
    color: #f3f4f6;
    border-radius: 8px;
    padding: 6px 11px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .btn:hover { background: #374151; }
  .btn.primario {
    background: #10b981;
    color: #052e16;
    border-color: #10b981;
    font-weight: 700;
  }
  .btn.primario:hover { background: #34d399; }
  .btn.peligro {
    background: #e11d48;
    color: #fff;
    border-color: #e11d48;
  }
  .btn.activo {
    background: #f59e0b;
    color: #111827;
    border-color: #f59e0b;
    font-weight: 700;
  }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .cuerpo-modal {
    flex: 1;
    display: flex;
    min-height: 0;
    overflow: hidden;
  }
  .escenario {
    flex: 1;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    overflow: auto;
    background: #0b0f19;
  }
  .panel-lateral {
    width: 320px;
    max-width: 38vw;
    background: #111827;
    border-left: 1px solid #1f2937;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
    font-size: 12px;
  }
  .campo {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .campo label {
    color: #9ca3af;
    font-weight: 600;
    font-size: 12px;
  }
  .entrada, .area, .selector {
    width: 100%;
    border: 1px solid #374151;
    background: #0b0f19;
    color: #f9fafb;
    border-radius: 8px;
    padding: 7px 9px;
    font-size: 12px;
  }
  .area {
    resize: vertical;
    min-height: 64px;
  }
  .item-pin {
    background: #1f2937;
    border: 1px solid #374151;
    border-radius: 10px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .badge-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #f43f5e;
    color: #fff;
    font-weight: 700;
    font-size: 12px;
    flex-shrink: 0;
  }
  .codigo {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: #93c5fd;
    word-break: break-all;
  }
  .toast {
    position: fixed;
    right: 16px;
    bottom: 66px;
    z-index: 2147483647;
    max-width: 380px;
    background: #111827;
    color: #f9fafb;
    border: 1px solid #374151;
    border-radius: 12px;
    padding: 10px 14px;
    font-size: 12px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
  }
  .toast a { color: #34d399; text-decoration: underline; }
  .toast.error { border-color: #e11d48; }
  .borde-voz {
    position: fixed;
    inset: 0;
    z-index: 2147483642;
    pointer-events: none;
    border: 3px solid #f43f5e;
    box-shadow: inset 0 0 24px rgba(244, 63, 94, 0.35);
  }
  .laser-canvas {
    position: fixed;
    inset: 0;
    z-index: 2147483643;
    pointer-events: none;
  }
  .subtitulo-vivo {
    position: fixed;
    left: 50%;
    bottom: 70px;
    transform: translateX(-50%);
    z-index: 2147483644;
    background: rgba(17, 24, 39, 0.9);
    color: #f9fafb;
    border: 1px solid rgba(244, 63, 94, 0.6);
    border-radius: 10px;
    padding: 8px 14px;
    max-width: min(720px, 90vw);
    font-size: 13px;
    text-align: center;
    pointer-events: none;
  }
  .timeline {
    position: relative;
    height: 30px;
    background: #1f2937;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid #374151;
  }
  .marca-tl {
    position: absolute;
    top: 3px;
    bottom: 3px;
    width: 4px;
    border-radius: 2px;
    transform: translateX(-50%);
    cursor: pointer;
    border: 0;
    padding: 0;
  }
`;
