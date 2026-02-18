document.addEventListener("DOMContentLoaded", function(event) {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    
    // Clipping prevention: global 0.8, per-voice 1/N; blend splits so primary + blend = 1/N per key
    const globalGain = audioCtx.createGain();
    globalGain.gain.setValueAtTime(0.8, audioCtx.currentTime);
    globalGain.connect(audioCtx.destination);
    
    const nyquist = audioCtx.sampleRate / 2;
    
    // get all values from DOM 
    function getAttackTime() { const el = document.getElementById('adsr-attack'); return el ? Number(el.value) : 0.2; }
    function getDecayTime() { const el = document.getElementById('adsr-decay'); return el ? Number(el.value) : 0.2; }
    function getSustainLevel() { const el = document.getElementById('adsr-sustain'); const v = el ? Number(el.value) : 0.7; return Math.max(0, Math.min(1, v)); }
    function getReleaseTime() { const el = document.getElementById('adsr-release'); return el ? Number(el.value) : 0.3; }
    function getAdditiveCount() { const el = document.getElementById('additive-count'); return el ? Math.max(3, Math.min(6, Number(el.value))) : 3; }
    function getAMModFreq() { const el = document.getElementById('am-freq'); return el ? Number(el.value) : 8; }
    function getAMDepth() { const el = document.getElementById('am-depth'); return el ? Number(el.value) : 0.5; }
    function getFMModFreq() { const el = document.getElementById('fm-freq'); return el ? Number(el.value) : 300; }
    function getFMModIndex() { const el = document.getElementById('fm-index'); return el ? Number(el.value) : 200; }
    function getBlendMode() { const el = document.getElementById('blend-mode'); return el ? el.value : 'none'; }
    function getBlendAmount() { const el = document.getElementById('blend-amount'); const v = el ? Number(el.value) / 100 : 0; return Math.max(0, Math.min(1, v)); }
    function getLFOEnabled() { const el = document.getElementById('lfo-enabled'); return el ? el.checked : true; }
    
    // Additive: build n partials with amplitudes that sum to 1 (decay 0.6 per harmonic)
    function getAdditivePartials(n) {
        n = Math.max(3, Math.min(6, n));
        const raw = [];
        let sum = 0;
        for (let h = 1; h <= n; h++) {
            const amp = Math.pow(0.6, h - 1);
            raw.push({ freqRatio: h, amplitude: amp });
            sum += amp;
        }
        return raw.map(function(p) { return { freqRatio: p.freqRatio, amplitude: p.amplitude / sum }; });
    }
    
    // Range inputs: update displayed value. Make sure we see all values correctly
    function bindRange(id, valId, fmt) {
        const r = document.getElementById(id);
        const v = document.getElementById(valId);
        if (!r || !v) return;
        function update() { v.textContent = fmt ? fmt(Number(r.value)) : r.value; }
        r.addEventListener('input', update);
        update();
    }
    bindRange('adsr-attack', 'adsr-attack-val', function(x) { return x.toFixed(2); });
    bindRange('adsr-decay', 'adsr-decay-val', function(x) { return x.toFixed(2); });
    bindRange('adsr-sustain', 'adsr-sustain-val', function(x) { return x.toFixed(2); });
    bindRange('adsr-release', 'adsr-release-val', function(x) { return x.toFixed(2); });
    bindRange('additive-count', 'additive-count-val', null);
    bindRange('am-freq', 'am-freq-val', function(x) { return x; });
    bindRange('am-depth', 'am-depth-val', function(x) { return x.toFixed(2); });
    bindRange('fm-freq', 'fm-freq-val', function(x) { return x; });
    bindRange('fm-index', 'fm-index-val', function(x) { return x; });
    bindRange('additive-count', 'additive-count-val', null);
    bindRange('blend-amount', 'blend-amount-val', function(x) { return x + '%'; });
    
    // Bottom row: Z-M plays C4 to B4, with sharps on S, D, G, H, J 
    // Top row: Q-U plays C5 to B5, with sharps on 2, 3, 5, 6, 7 
    const keyboardFrequencyMap = {
        '90': 261.625565300598634,  //Z - C
        '83': 277.182630976872096,  //S - C#
        '88': 293.664767917407560,  //X - D
        '68': 311.126983722080910,  //D - D#
        '67': 329.627556912869929,  //C - E
        '86': 349.228231433003884,  //V - F
        '71': 369.994422711634398,  //G - F#
        '66': 391.995435981749294,  //B - G
        '72': 415.304697579945138,  //H - G#
        '78': 440.000000000000000,  //N - A
        '74': 466.163761518089916,  //J - A#
        '77': 493.883301256124111,  //M - B
        '81': 523.251130601197269,  //Q - C
        '50': 554.365261953744192,  //2 - C#
        '87': 587.329535834815120,  //W - D
        '51': 622.253967444161821,  //3 - D#
        '69': 659.255113825739859,  //E - E
        '82': 698.456462866007768,  //R - F
        '53': 739.988845423268797,  //5 - F#
        '84': 783.990871963498588,  //T - G
        '54': 830.609395159890277,  //6 - G#
        '89': 880.000000000000000,  //Y - A
        '55': 932.327523036179832,  //7 - A#
        '85': 987.766602512248223,  //U - B
    };
    
   
    const waveformSelect = document.getElementById('waveform');
    const synthesisSelect = document.getElementById('synthesis');
    
    // Blur dropdown after selection to prevent stuck notes (problem in my HW 1)
    waveformSelect.addEventListener('change', function() {
        this.blur();
    });
    if (synthesisSelect) {
        synthesisSelect.addEventListener('change', function() {
            this.blur();
        });
    }

    // LFO: adds vibrato (pitch modulation) to the main oscillator of each voice. WE CAN EDIT THIS IF WE WANT. I did not make this part of the UI
    const LFO_FREQ = 2;           // Hz — slow enough to hear as vibrato
    const LFO_VIBRATO_DEPTH = 8;  // Hz deviation/delta
    const lfo = audioCtx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(LFO_FREQ, audioCtx.currentTime);
    const vibratoDepth = audioCtx.createGain();
    vibratoDepth.gain.value = LFO_VIBRATO_DEPTH;
    lfo.connect(vibratoDepth);
    lfo.start(audioCtx.currentTime);

    //Added my octave shift here
    let octaveShift = 0;
    const octaveDisplay = document.getElementById('octave-display');
    
    function updateOctaveDisplay() {
        if (octaveDisplay) {
            const sign = octaveShift >= 0 ? '+' : '';
            octaveDisplay.textContent = `Octave: ${sign}${octaveShift}`;
        }
    }
    
    //Add key listeners
    window.addEventListener('keydown', keyDown, false);
    window.addEventListener('keyup', keyUp, false);

    //Track active oscillators and their gain nodes for each key
    const activeOscillators = {};
    
    //Get the number of active voices
    function getVoiceCount() {
        return Object.keys(activeOscillators).length;
    }
    
    //Calculate per-voice gain to prevent clipping 
    function getPerVoiceGain() {
        const voiceCount = getVoiceCount();
        return voiceCount > 0 ? 1 / voiceCount : 1;
    }
    
    //Update all active voices gains when voice count changes
    function updateAllGains() {
        const perVoice = getPerVoiceGain();
        const blendAmt = getBlendMode() !== 'none' ? getBlendAmount() : 0;
        const peakGain = Math.min(1, perVoice * (1 - blendAmt));
        const sustainGain = Math.min(1, peakGain * getSustainLevel());
        const peakBlend = Math.min(1, perVoice * blendAmt);
        const sustainBlend = Math.min(1, peakBlend * getSustainLevel());
        const now = audioCtx.currentTime;
        
        for (const key in activeOscillators) {
            const v = activeOscillators[key];
            const { noteGain } = v;
            v.sustainGain = sustainGain;
            noteGain.gain.cancelScheduledValues(now);
            noteGain.gain.setValueAtTime(noteGain.gain.value, now);
            noteGain.gain.setTargetAtTime(sustainGain, now, 0.02);
            if (v.blendNoteGain) {
                v.blendNoteGain.gain.cancelScheduledValues(now);
                v.blendNoteGain.gain.setValueAtTime(v.blendNoteGain.gain.value, now);
                v.blendNoteGain.gain.setTargetAtTime(sustainBlend, now, 0.02);
            }
        }
    }
    
    function keyDown(event) {
        const key = (event.detail || event.which).toString();
        
        //Arrow keys for octave shift here!
        if (event.key === 'ArrowUp') {
            event.preventDefault(); // Prevent dropdown navigation
            document.activeElement.blur(); // Remove focus from any element
            octaveShift++;
            updateOctaveDisplay();
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault(); // Prevent dropdown navigation
            document.activeElement.blur(); // Remove focus from any element
            octaveShift--;
            updateOctaveDisplay();
            return;
        }
        
        if (keyboardFrequencyMap[key] && !activeOscillators[key]) {
            playNote(key);
        }
    }

    function keyUp(event) {
        const key = (event.detail || event.which).toString();
        if (keyboardFrequencyMap[key] && activeOscillators[key]) {
            stopNote(key);
        }
    }
    
    function playNote(key) {
        //Apply octave shift to frequency
        const baseFreq = keyboardFrequencyMap[key];
        const frequency = baseFreq * Math.pow(2, octaveShift);
        
        if (frequency >= nyquist) {
            console.warn(`Frequency ${frequency}Hz exceeds Nyquist limit (${nyquist}Hz)`);
            return;
        }
        
        const synthesisMode = synthesisSelect ? synthesisSelect.value : 'basic';
        const now = audioCtx.currentTime;

        // Single per-note gain for ADSR — all partials share this envelope
        const noteGain = audioCtx.createGain();
        noteGain.gain.setValueAtTime(0, now);
        noteGain.connect(globalGain);

        if (synthesisMode === 'additive') {
            // Additive: N partials from UI, amplitudes sum to 1, same envelope
            const partials = getAdditivePartials(getAdditiveCount());
            const oscillators = [];
            for (const partial of partials) {
                const partialFreq = frequency * partial.freqRatio;
                if (partialFreq >= nyquist) continue;
                const osc = audioCtx.createOscillator();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(partialFreq, now);
                const partialGain = audioCtx.createGain();
                partialGain.gain.setValueAtTime(partial.amplitude, now);
                osc.connect(partialGain);
                partialGain.connect(noteGain);
                osc.start(now);
                oscillators.push(osc);
            }
            if (oscillators.length === 0) return;
            activeOscillators[key] = { oscillators, noteGain };

        } else if (synthesisMode === 'am') {
            const carrier = audioCtx.createOscillator();
            carrier.type = 'sine';
            carrier.frequency.setValueAtTime(frequency, now);
            const modulator = audioCtx.createOscillator();
            modulator.type = 'sine';
            modulator.frequency.setValueAtTime(getAMModFreq(), now);
            const amDepth = getAMDepth();
            const modulated = audioCtx.createGain();
            modulated.gain.value = 1 - amDepth;
            const depth = audioCtx.createGain();
            depth.gain.value = amDepth;
            modulator.connect(depth);
            depth.connect(modulated.gain);  
            carrier.connect(modulated);
            modulated.connect(noteGain);
            carrier.start(now);
            modulator.start(now);
            activeOscillators[key] = { oscillators: [carrier, modulator], noteGain };

        } else if (synthesisMode === 'fm') {
            const carrier = audioCtx.createOscillator();
            carrier.type = 'sine';
            carrier.frequency.setValueAtTime(frequency, now);
            const modulatorFreq = audioCtx.createOscillator();
            modulatorFreq.type = 'sine';
            modulatorFreq.frequency.setValueAtTime(getFMModFreq(), now);
            const modulationIndex = audioCtx.createGain();
            modulationIndex.gain.value = Math.min(getFMModIndex(), frequency * 0.4, (nyquist - frequency) * 0.9);
            modulatorFreq.connect(modulationIndex);
            modulationIndex.connect(carrier.frequency);
            carrier.connect(noteGain);
            carrier.start(now);
            modulatorFreq.start(now);
            activeOscillators[key] = { oscillators: [carrier, modulatorFreq], noteGain };
        
        } else {
            // Basic mode (HW 1)
            const osc = audioCtx.createOscillator();
            osc.frequency.setValueAtTime(frequency, now);
            osc.type = waveformSelect.value;
            osc.connect(noteGain);
            osc.start(now);
            activeOscillators[key] = { oscillators: [osc], noteGain };
        }
        
        // Optional blend: second synthesis path mixed with primary
        const blendMode = getBlendMode();
        const blendAmt = blendMode !== 'none' ? getBlendAmount() : 0;
        if (blendAmt > 0 && blendMode) {
            const blendNoteGain = audioCtx.createGain();
            blendNoteGain.gain.setValueAtTime(0, now);
            blendNoteGain.connect(globalGain);
            let blendOscillators = [];
            if (blendMode === 'additive') {
                const partials = getAdditivePartials(getAdditiveCount());
                for (const partial of partials) {
                    const partialFreq = frequency * partial.freqRatio;
                    if (partialFreq >= nyquist) continue;
                    const osc = audioCtx.createOscillator();
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(partialFreq, now);
                    const partialGain = audioCtx.createGain();
                    partialGain.gain.setValueAtTime(partial.amplitude, now);
                    osc.connect(partialGain);
                    partialGain.connect(blendNoteGain);
                    osc.start(now);
                    blendOscillators.push(osc);
                }
            } else if (blendMode === 'am') {
                const carrier = audioCtx.createOscillator();
                carrier.type = 'sine';
                carrier.frequency.setValueAtTime(frequency, now);
                const modulator = audioCtx.createOscillator();
                modulator.type = 'sine';
                modulator.frequency.setValueAtTime(getAMModFreq(), now);
                const amDepth = getAMDepth();
                const modulated = audioCtx.createGain();
                modulated.gain.value = 1 - amDepth;
                const depth = audioCtx.createGain();
                depth.gain.value = amDepth;
                modulator.connect(depth);
                depth.connect(modulated.gain);
                carrier.connect(modulated);
                modulated.connect(blendNoteGain);
                carrier.start(now);
                modulator.start(now);
                blendOscillators = [carrier, modulator];
            } else if (blendMode === 'fm') {
                const carrier = audioCtx.createOscillator();
                carrier.type = 'sine';
                carrier.frequency.setValueAtTime(frequency, now);
                const modulatorFreq = audioCtx.createOscillator();
                modulatorFreq.type = 'sine';
                modulatorFreq.frequency.setValueAtTime(getFMModFreq(), now);
                const modulationIndex = audioCtx.createGain();
                modulationIndex.gain.value = Math.min(getFMModIndex(), frequency * 0.4, (nyquist - frequency) * 0.9);
                modulatorFreq.connect(modulationIndex);
                modulationIndex.connect(carrier.frequency);
                carrier.connect(blendNoteGain);
                carrier.start(now);
                modulatorFreq.start(now);
                blendOscillators = [carrier, modulatorFreq];
            } else {
                const osc = audioCtx.createOscillator();
                osc.frequency.setValueAtTime(frequency, now);
                osc.type = waveformSelect.value;
                osc.connect(blendNoteGain);
                osc.start(now);
                blendOscillators = [osc];
            }
            if (blendOscillators.length > 0) {
                activeOscillators[key].blendOscillators = blendOscillators;
                activeOscillators[key].blendNoteGain = blendNoteGain;
            }
        }
        
        // Per-voice gain: 1/N total; with blend, primary gets (1-blend)*1/N and blend gets blend*1/N so sum stays 1/N (no clipping)
        const perVoice = getPerVoiceGain();
        const peakGain = Math.min(1, perVoice * (1 - blendAmt));
        const sustainGain = Math.min(1, peakGain * getSustainLevel());
        const attackTime = getAttackTime();
        const decayTime = getDecayTime();
        
        activeOscillators[key].sustainGain = sustainGain;
        
        // ADSR: exponential ramping via setTargetAtTime (exponential approach to target; release uses this so we can ramp to 0)
        noteGain.gain.setTargetAtTime(peakGain, now, attackTime / 3);
        noteGain.gain.setTargetAtTime(sustainGain, now + attackTime, decayTime / 3);
        
        // Blend voice ADSR and LFO (same exponential ramping)
        if (activeOscillators[key].blendNoteGain) {
            const peakBlend = Math.min(1, perVoice * blendAmt);
            const sustainBlend = Math.min(1, peakBlend * getSustainLevel());
            activeOscillators[key].blendNoteGain.gain.setTargetAtTime(peakBlend, now, attackTime / 3);
            activeOscillators[key].blendNoteGain.gain.setTargetAtTime(sustainBlend, now + attackTime, decayTime / 3);
            if (getLFOEnabled()) { vibratoDepth.connect(activeOscillators[key].blendOscillators[0].frequency); }
        }
        
        // LFO vibrato: modulate the main oscillator frequency when enabled
        if (getLFOEnabled()) { vibratoDepth.connect(activeOscillators[key].oscillators[0].frequency); }
        
        updateAllGains();
    }
    
    function stopNote(key) {
        const voice = activeOscillators[key];
        const { oscillators, noteGain } = voice;
        const now = audioCtx.currentTime;
        const releaseTime = getReleaseTime();
        const stopAt = now + releaseTime;
        
        // Disconnect LFO from primary and blend 
        try { vibratoDepth.disconnect(oscillators[0].frequency); } catch (e) { }
        if (voice.blendOscillators && voice.blendOscillators[0]) {
            try { vibratoDepth.disconnect(voice.blendOscillators[0].frequency); } catch (e) { }
        }
        
        // Release: exponential ramp to 0
        noteGain.gain.cancelScheduledValues(now);
        noteGain.gain.setValueAtTime(noteGain.gain.value, now);
        noteGain.gain.setTargetAtTime(0, now, releaseTime / 3);
        for (const osc of oscillators) { osc.stop(stopAt); }
        
        if (voice.blendNoteGain && voice.blendOscillators) {
            voice.blendNoteGain.gain.cancelScheduledValues(now);
            voice.blendNoteGain.gain.setValueAtTime(voice.blendNoteGain.gain.value, now);
            voice.blendNoteGain.gain.setTargetAtTime(0, now, releaseTime / 3);
            for (const osc of voice.blendOscillators) { osc.stop(stopAt); }
        }
        
        delete activeOscillators[key];
        updateAllGains();
    }
});