const boton = document.getElementById('pedir');
const estado = document.getElementById('estado');

boton?.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    if (estado) estado.textContent = 'Permiso concedido. Ya puedes cerrar esta pestaña y usar Alt+V.';
  } catch (err) {
    if (estado) {
      estado.textContent = `No se concedió el permiso: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
});
