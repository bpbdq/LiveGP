// Keep stable display IDs across redraws. MIDI still uses the original bars.
function repeatVoices(source, bar, model) {
  const notes = new Map();
  const voices = source.voices.map(original => {
    const voice = Object.create(original);
    voice.id = new model.Voice().id;
    voice.bar = bar;
    voice._beatLookup = new Map();
    const groups = new Map();
    let previous = null;
    voice.beats = original.beats.map(beat => {
      const copy = Object.create(beat);
      copy.id = new model.Beat().id;
      copy.voice = voice;
      copy.previousBeat = previous;
      copy.nextBeat = null;
      if (previous) previous.nextBeat = copy;
      previous = copy;
      voice._beatLookup.set(copy.playbackStart,copy);
      if (beat.tupletGroup) {
        const group = beat.tupletGroup;
        if (!groups.has(group)) groups.set(group,Object.assign(Object.create(group),{voice,beats:[]}));
        copy.tupletGroup = groups.get(group);
        copy.tupletGroup.beats.push(copy);
      }
      copy.notes = beat.notes.map(note => {
        const n = Object.create(note);
        n.id = new model.Note().id;
        n.beat = copy;
        n.liveGPOriginal = note;
        notes.set(note,n);
        return n;
      });
      for (const key of ["minNote","maxNote","minStringNote","maxStringNote"])
        copy[key] = notes.get(beat[key]) ?? null;
      for (const key of ["noteStringLookup","noteValueLookup"])
        copy[key] = new Map(Array.from(beat[key], ([k,n])=>[k,notes.get(n)]));
      return copy;
    });
    for (const copy of voice.beats) {
      const group = copy.graceGroup;
      if (!group) continue;
      if (!groups.has(group)) {
        const grace = Object.create(group);
        grace.beats = group.beats.map(b=>voice.beats[b.index]);
        grace.finish();
        groups.set(group,grace);
      }
      copy.graceGroup = groups.get(group);
    }
    return voice;
  });
  return voices;
}

// Link adjacent copies only after both halves of a double simile exist.
function connectRepeat(bar) {
  for (const [index,voice] of bar.voices.entries()) {
    if (!voice.beats.length) continue;
    voice.beats[0].previousBeat = bar.previousBar?.voices[index]?.beats.at(-1) ?? null;
    voice.beats.at(-1).nextBeat = bar.nextBar?.voices[index]?.beats[0] ?? null;
    for (const beat of voice.beats) for (const note of beat.notes) {
      const original = note.liveGPOriginal;
      for (const key of ["tieOrigin","tieDestination","effectSlurOrigin","effectSlurDestination",
        "hammerPullOrigin","hammerPullDestination","slideOrigin","slideTarget","slurOrigin","slurDestination"]) {
        const target = original[key];
        if (!target) continue;
        const offset = target.beat.voice.bar.index - original.beat.voice.bar.index;
        const neighbor = offset ? bar.staff?.bars[bar.index+offset] : bar;
        const other = neighbor?.voices[index]?.beats[target.beat.index];
        note[key] = other?.notes.find(n=>n.liveGPOriginal===target) ?? null;
      }
      if (!note.tieOrigin) note.isTieDestination = false;
    }
  }
}

export function setNotation(track, options, audio, model) {
  // Capture unfiltered voices once. Repeated bars may refer to other repeats.
  if (!track.notation) {
    const sources = new Map();
    for (const row of track.bars) {
      const b = row.bar, mark = b.simileMark;
      const ref = mark === 1 ? b.previousBar : b.previousBar?.previousBar;
      row.source = mark ? sources.get(ref) : row;
      sources.set(b,row.source);
      row.mark = mark;
      row.filled = [...b.filledVoices];
      row.original = {voices:row.voices, simileMark:mark, _isEmpty:b._isEmpty,
        _isRestOnly:b._isRestOnly, shortestDuration:b.shortestDuration};
      row.slashes = row.voices.flatMap(v=>v.beats.filter(beat=>beat.slashed && beat.notes.length));
    }
    track.notation = true;
  }
  for (const row of track.bars) {
    const b = row.bar;
    for (const beat of row.slashes) beat.slashed = audio || !options.expandSlashes;
    const expand = row.mark && row.source && options.expandSimiles;
    if (expand) row.copies ??= repeatVoices(row.source,b,model);
    b.liveGPRepeatVoices = expand ? row.copies : undefined;
    if (expand && !audio) {
      Object.assign(b,row.source.original,{simileMark:0,voices:row.copies});
    } else Object.assign(b,row.original);
    row.displayFilled = expand && !audio ? row.source.filled : row.filled;
  }
  if (options.expandSimiles && !audio)
    for (const {bar} of track.bars) if (bar.liveGPRepeatVoices) connectRepeat(bar);
}
