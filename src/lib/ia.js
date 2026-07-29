// =============================================================
//  IA — Workers AI
// =============================================================
//  Todo lo de acá degrada con elegancia: si el binding no está
//  configurado o el modelo falla, se devuelve un resultado vacío
//  con el motivo. La IA asiste; que no ande no puede frenar el trabajo.
// =============================================================

const MODELO_TEXTO = '@cf/meta/llama-3.1-8b-instruct';
const MODELO_AUDIO = '@cf/openai/whisper';

export class IANoDisponible extends Error {
  constructor(motivo) {
    super(motivo);
    this.disponible = false;
  }
}

async function generarTexto(env, { sistema, prompt, maxTokens = 700 }) {
  if (!env.AI) throw new IANoDisponible('Workers AI no está configurado (falta el binding "AI")');

  try {
    const salida = await env.AI.run(env.MODELO_TEXTO ?? MODELO_TEXTO, {
      messages: [
        { role: 'system', content: sistema },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxTokens,
    });
    const texto = (salida?.response ?? salida?.result?.response ?? '').trim();
    if (!texto) throw new IANoDisponible('El modelo devolvió una respuesta vacía');
    return texto;
  } catch (e) {
    if (e instanceof IANoDisponible) throw e;
    throw new IANoDisponible(`Falló el modelo: ${String(e?.message ?? e).slice(0, 200)}`);
  }
}

/**
 * Genera opciones de caption para una pieza.
 * El tono de voz del cliente va en el system prompt: es lo que hace
 * que el texto suene a la marca y no a un bot genérico.
 */
export async function generarCaption(env, { pieza, cliente, cantidad = 3 }) {
  const sistema = [
    'Sos redactor publicitario de una agencia argentina.',
    'Escribís en español rioplatense, con voseo, natural y sin sonar a IA.',
    'Prohibido: emojis salvo que se pidan, hashtags dentro del texto,',
    'frases hechas de marketing ("no te lo pierdas", "descubrí el secreto"),',
    'y signos de exclamación de más.',
    cliente.tone_of_voice ? `\nTono de voz de la marca: ${cliente.tone_of_voice}` : '',
  ].join(' ');

  const prompt = [
    `Marca: ${cliente.name}${cliente.industry ? ` (${cliente.industry})` : ''}`,
    `Formato: ${pieza.format ?? 'post'}`,
    `Título interno: ${pieza.title}`,
    pieza.hook ? `Gancho: ${pieza.hook}` : '',
    pieza.script ? `Guión / contenido:\n${pieza.script}` : '',
    pieza.cta ? `Llamado a la acción: ${pieza.cta}` : '',
    '',
    `Escribí ${cantidad} opciones de texto para la publicación.`,
    'Cada una de 2 a 4 líneas. Separalas exactamente con "---".',
    'No numeres las opciones ni agregues títulos. Solo el texto.',
  ].filter(Boolean).join('\n');

  const texto = await generarTexto(env, { sistema, prompt });

  return texto
    .split(/\n*---+\n*/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, cantidad);
}

/** Sugiere hashtags a partir de la pieza y el rubro del cliente. */
export async function generarHashtags(env, { pieza, cliente, cantidad = 12 }) {
  const sistema =
    'Sos community manager. Devolvés solo hashtags en español, ' +
    'separados por espacios, sin explicaciones ni texto adicional.';

  const prompt = [
    `Marca: ${cliente.name}${cliente.industry ? `, rubro ${cliente.industry}` : ''}`,
    `Contenido: ${pieza.title}${pieza.hook ? ` — ${pieza.hook}` : ''}`,
    '',
    `Devolvé ${cantidad} hashtags relevantes: mezclá algunos amplios y otros de nicho.`,
    'Evitá los genéricos vacíos tipo #instagood o #love.',
  ].join('\n');

  const texto = await generarTexto(env, { sistema, prompt, maxTokens: 200 });

  return [...new Set(
    texto.split(/[\s,]+/)
      .map((t) => t.trim())
      .filter((t) => t.startsWith('#') && t.length > 2)
  )].slice(0, cantidad);
}

/** Propone en qué otros formatos reutilizar una pieza. */
export async function sugerirRepurposing(env, { pieza, cliente }) {
  const sistema =
    'Sos estratega de contenido. Respondés SOLO con un array JSON válido, sin texto alrededor.';

  const prompt = [
    `Marca: ${cliente.name}`,
    `Pieza original (${pieza.format ?? 'video'}): ${pieza.title}`,
    pieza.script ? `Contenido:\n${pieza.script.slice(0, 1500)}` : '',
    '',
    'Proponé 3 formas de reutilizar este material en otros formatos.',
    'Respondé un array JSON donde cada elemento tenga exactamente estas claves:',
    '{"formato": "reel|post|carousel|story|short|article", "titulo": "...", "idea": "..."}',
  ].filter(Boolean).join('\n');

  const texto = await generarTexto(env, { sistema, prompt, maxTokens: 600 });

  // Los modelos suelen envolver el JSON en explicaciones o en ```json.
  const match = texto.match(/\[[\s\S]*\]/);
  if (!match) throw new IANoDisponible('El modelo no devolvió un JSON reconocible');

  try {
    const propuestas = JSON.parse(match[0]);
    const FORMATOS = ['reel', 'post', 'carousel', 'story', 'short', 'article'];
    return propuestas
      .filter((p) => p && p.titulo && FORMATOS.includes(p.formato))
      .slice(0, 5);
  } catch {
    throw new IANoDisponible('El JSON del modelo vino mal formado');
  }
}

/** Transcribe audio o video con Whisper. */
export async function transcribir(env, bytes) {
  if (!env.AI) throw new IANoDisponible('Workers AI no está configurado');

  try {
    const salida = await env.AI.run(env.MODELO_AUDIO ?? MODELO_AUDIO, {
      audio: [...new Uint8Array(bytes)],
    });
    const texto = (salida?.text ?? '').trim();
    if (!texto) throw new IANoDisponible('No se detectó audio con habla');
    return texto;
  } catch (e) {
    if (e instanceof IANoDisponible) throw e;
    throw new IANoDisponible(`Falló la transcripción: ${String(e?.message ?? e).slice(0, 200)}`);
  }
}

/** Resume texto largo — minutas de reunión, notas, briefs. */
export async function resumir(env, { texto, enfoque = 'los puntos accionables' }) {
  const sistema =
    'Sos asistente de una agencia. Resumís en español rioplatense, ' +
    'en viñetas cortas y concretas. Sin relleno ni introducciones.';

  const prompt = [
    `Resumí el siguiente texto priorizando ${enfoque}.`,
    'Máximo 6 viñetas. Si hay compromisos o fechas, ponelos primero.',
    '',
    texto.slice(0, 6000),
  ].join('\n');

  return generarTexto(env, { sistema, prompt, maxTokens: 500 });
}
