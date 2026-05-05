

export class SoundManager {
    private static audioContext: AudioContext | null = null;
    private static masterGain: GainNode | null = null;
    private static musicGain: GainNode | null = null;
    private static analyser: AnalyserNode | null = null;
    private static dataArray: Uint8Array | null = null;
    private static bufferCache: Map<string, AudioBuffer> = new Map();
    
    // Music State
    private static defaultMusicBuffer: AudioBuffer | null = null;
    private static christmasMusicBuffer: AudioBuffer | null = null;
    
    private static defaultMusicDuration: number = 0;
    private static christmasMusicDuration: number = 0;
    
    private static isRenderingDefault: boolean = false;
    private static isRenderingChristmas: boolean = false;
    
    private static musicSource: AudioBufferSourceNode | null = null;
    private static isPlayingMusic: boolean = false;
    private static currentTheme: 'default' | 'christmas' = 'default';

    // Coin SFX State
    private coinStep: number = 0;
    private lastCoinTime: number = 0;
  
    // Continuous Sound Nodes (Instance based for specific car context)
    private engineOsc: OscillatorNode | null = null;
    private engineGain: GainNode | null = null;
    
    private windSource: AudioBufferSourceNode | null = null;
    private windGain: GainNode | null = null;

    private tireSource: AudioBufferSourceNode | null = null;
    private tireGain: GainNode | null = null;
    
    private isInitialized: boolean = false;

    constructor() {
      // Lazy init called on first interaction usually
      if (typeof window !== 'undefined' && !SoundManager.audioContext) {
          SoundManager.init();
      }
      if (SoundManager.audioContext && !this.isInitialized) {
          this.setupContinuousSounds();
          this.isInitialized = true;
      }
    }
    
    public static init() {
        if (typeof window === 'undefined') return;

        if (!SoundManager.audioContext) {
            const AudioContextClass = (window.AudioContext || (window as any).webkitAudioContext);
            if (AudioContextClass) {
                const ctx = new AudioContextClass();
                SoundManager.audioContext = ctx;

                // 1. Master Gain
                const masterGain = ctx.createGain();
                masterGain.gain.value = 0.4; // Slightly increased master
                SoundManager.masterGain = masterGain;

                // 2. Music Gain (sub-master)
                const musicGain = ctx.createGain();
                musicGain.gain.value = 0.8; // Increased base music volume
                musicGain.connect(masterGain);
                SoundManager.musicGain = musicGain;

                // 3. Analyser
                const analyser = ctx.createAnalyser();
                analyser.fftSize = 256; 
                SoundManager.analyser = analyser;
                SoundManager.dataArray = new Uint8Array(analyser.frequencyBinCount);

                masterGain.connect(analyser);
                analyser.connect(ctx.destination);
                
                // Create Noise Buffers once
                SoundManager.createNoiseBuffer('white', ctx);
                SoundManager.createNoiseBuffer('brown', ctx);
                
                // Trigger Music Pre-render if not already done via preload
                SoundManager.preload();
            }
        } else if (SoundManager.audioContext.state === 'suspended') {
            SoundManager.audioContext.resume();
        }
    }

    // Start rendering both tracks if needed
    public static preload() {
        if (!SoundManager.defaultMusicBuffer && !SoundManager.isRenderingDefault) {
            SoundManager.renderMusicLoop('default');
        }
        if (!SoundManager.christmasMusicBuffer && !SoundManager.isRenderingChristmas) {
            SoundManager.renderMusicLoop('christmas');
        }
    }

    public static isMusicReady(): boolean {
        // Return true if the current theme's music is ready
        if (SoundManager.currentTheme === 'christmas') {
            return !!SoundManager.christmasMusicBuffer;
        }
        return !!SoundManager.defaultMusicBuffer;
    }

    public static setMusicTheme(theme: 'default' | 'christmas') {
        if (SoundManager.currentTheme !== theme) {
            SoundManager.currentTheme = theme;
            if (SoundManager.isPlayingMusic) {
                SoundManager.startMusic(); // Restart with new theme
            }
        }
    }

    private static createNoiseBuffer(type: 'white' | 'brown', ctx: AudioContext) {
        if (SoundManager.bufferCache.has(type)) return;

        const bufferSize = ctx.sampleRate * 2; // 2 seconds
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        
        let lastOut = 0;
        for (let i = 0; i < bufferSize; i++) {
            if (type === 'white') {
                data[i] = Math.random() * 2 - 1;
            } else {
                // Brown noise approximation
                const white = Math.random() * 2 - 1;
                data[i] = (lastOut + (0.02 * white)) / 1.02;
                lastOut = data[i];
                data[i] *= 3.5; // Compensate for gain loss
            }
        }
        SoundManager.bufferCache.set(type, buffer);
    }

    // --- MUSIC PRE-RENDERING ---

    private static async renderMusicLoop(type: 'default' | 'christmas') {
        if (type === 'default') SoundManager.isRenderingDefault = true;
        else SoundManager.isRenderingChristmas = true;
        
        // For Christmas, let's use a slightly faster, more cheerful tempo
        const bpm = type === 'christmas' ? 120 : 105;
        const stepTime = (60 / bpm) / 2; // 8th notes
        const totalSteps = 128; // 16 bars
        
        const musicDuration = totalSteps * stepTime;
        if (type === 'default') SoundManager.defaultMusicDuration = musicDuration;
        else SoundManager.christmasMusicDuration = musicDuration;

        const renderDuration = musicDuration + 2; // Render extra for tails

        // Use Offline Context
        const OfflineCtx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
        // Standard sample rate 44100 is safe
        const ctx = new OfflineCtx(1, 44100 * renderDuration, 44100);
        
        // Temporary Master for offline rendering
        const master = ctx.createGain();
        master.gain.value = 0.8; // Increased render volume
        master.connect(ctx.destination);

        // Schedule the entire loop
        for (let i = 0; i < totalSteps; i++) {
            const time = i * stepTime;
            SoundManager.scheduleStep(i, time, ctx, master, type);
        }

        try {
            const renderedBuffer = await ctx.startRendering();
            if (type === 'default') {
                SoundManager.defaultMusicBuffer = renderedBuffer;
                SoundManager.isRenderingDefault = false;
                // Dispatch event for UI only on default ready
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('music-ready'));
                }
            } else {
                SoundManager.christmasMusicBuffer = renderedBuffer;
                SoundManager.isRenderingChristmas = false;
            }

            // If play was requested during render and we just finished the needed buffer, start it now
            if (SoundManager.isPlayingMusic && SoundManager.currentTheme === type) {
                SoundManager.startBuffer();
            }
        } catch (e) {
            console.error("Failed to render music", e);
            if (type === 'default') SoundManager.isRenderingDefault = false;
            else SoundManager.isRenderingChristmas = false;
        }
    }

    private static scheduleStep(globalStep: number, time: number, ctx: BaseAudioContext, dest: AudioNode, type: 'default' | 'christmas') {
        // Sequence Logic (Intro -> Build -> Drop -> Outro)
        const isIntro = globalStep < 32;        
        const isBuild = globalStep >= 32 && globalStep < 64; 
        const isDrop = globalStep >= 64 && globalStep < 96;  
        const isOutro = globalStep >= 96;       

        const chordStep = globalStep % 32;
        
        let chordRoot = 220; // Default A3
        let chordType = 'minor'; 

        if (type === 'christmas') {
            // Cheerful Major Progression: C - G - Am - F
            if (chordStep < 8) { chordRoot = 261.63; chordType = 'major'; } // C4
            else if (chordStep < 16) { chordRoot = 196.00; chordType = 'major'; } // G3
            else if (chordStep < 24) { chordRoot = 220.00; chordType = 'minor'; } // A3
            else { chordRoot = 174.61; chordType = 'major'; } // F3
        } else {
            // Original: Am - F - C - G
            if (chordStep < 8) { chordRoot = 220; chordType = 'minor'; } 
            else if (chordStep < 16) { chordRoot = 174.61; chordType = 'major'; } 
            else if (chordStep < 24) { chordRoot = 261.63; chordType = 'major'; } 
            else { chordRoot = 196.00; chordType = 'major'; } 
        }

        const isChristmas = type === 'christmas';

        // --- DRUMS / PERCUSSION ---
        if (isChristmas) {
            // Sleigh Bells: Constant upbeat rhythm (shake-shake-shake-shake)
            if (globalStep % 2 === 0) SoundManager.playSleighBell(ctx, dest, time);
            
            // Kick pattern: Simple 4-on-the-floor for drop, softer for build
            if (isBuild && globalStep % 4 === 0) SoundManager.playKick(ctx, dest, time, 0.6);
            if (isDrop || isOutro) {
                if (globalStep % 4 === 0) SoundManager.playKick(ctx, dest, time, 0.8);
                // Add a snare/clap on the 2 and 4 for drive in the drop
                if (isDrop && globalStep % 4 === 2) SoundManager.playSnare(ctx, dest, time); 
                if (globalStep === 64) SoundManager.playChime(ctx, dest, time + 0.1, 880); 
            }
        } else {
            // Standard EDM Drums
            if (isBuild) {
                if (globalStep % 2 !== 0) SoundManager.playHiHat(ctx, dest, time);
                if (globalStep >= 56 && globalStep % 2 === 0) SoundManager.playSnare(ctx, dest, time);
            }
            if (isDrop || isOutro) {
                if (globalStep % 4 === 0) SoundManager.playKick(ctx, dest, time);
                if (globalStep % 4 === 2) SoundManager.playHiHat(ctx, dest, time);
                if (globalStep === 64) SoundManager.playCrash(ctx, dest, time);
            }
        }

        // --- BASS ---
        if (isDrop) {
            const wave = isChristmas ? 'triangle' : 'sawtooth';
            const vol = isChristmas ? 0.35 : 0.25;
            // Simple offbeat bass or driving bass
            if (globalStep % 2 !== 0) SoundManager.playNote(ctx, dest, chordRoot / 2, time, 0.2, wave, vol);
        } else if (isOutro) {
             const wave = isChristmas ? 'triangle' : 'sawtooth';
             if (globalStep % 4 === 0) SoundManager.playNote(ctx, dest, chordRoot / 2, time, 0.3, wave, 0.2);
        } else {
            // Atmospheric (Intro/Build)
            if (globalStep % 8 === 0) SoundManager.playNote(ctx, dest, chordRoot / 2, time, 0.8, 'triangle', 0.4); 
        }

        // --- MELODY / ARP ---
        const intervals = chordType === 'minor' ? [0, 3, 7, 12] : [0, 4, 7, 12];
        // Different arp pattern for Christmas (up-down-up)
        const patternIndices = isChristmas 
            ? [0, 1, 2, 3, 2, 1, 2, 3] // More movement
            : [0, 1, 2, 3, 2, 1, 0, 2];
            
        const noteIndex = patternIndices[globalStep % 8];
        const freq = chordRoot * Math.pow(2, intervals[noteIndex]/12);
        
        if (isChristmas) {
            // Bell Melody
            if (isDrop || isBuild) {
                // Bell Arp
                const vel = isBuild ? 0.1 + (globalStep - 32) / 320 : 0.2;
                // Shift up an octave for bells
                SoundManager.playBell(ctx, dest, freq * 2, time, 0.35, vel);
                
                // Add a harmony bell every 4 steps
                if (globalStep % 4 === 0) {
                     SoundManager.playBell(ctx, dest, freq * 4, time, 0.4, vel * 0.6);
                }
            } else if (isIntro || isOutro) {
                // Simple Bell Chimes
                if (globalStep % 4 === 0) {
                     SoundManager.playBell(ctx, dest, freq * 2, time, 1.0, 0.15);
                }
            }
        } else {
            // EDM Synths
            if (isDrop) {
                const velocity = 0.15 + Math.random() * 0.05;
                SoundManager.playNote(ctx, dest, freq, time, 0.15, 'square', velocity);
            } else if (isBuild) {
                const velocity = 0.1 + (globalStep - 32) / 320; 
                SoundManager.playNote(ctx, dest, freq, time, 0.2, 'triangle', velocity);
            } else if (isIntro || isOutro) {
                SoundManager.playNote(ctx, dest, freq, time, 0.2, 'sine', 0.1);
            }
        }

        // --- PADS ---
        if (!isDrop && globalStep % 8 === 0) {
            // Use Sine pad for Christmas for warmth, Sawtooth for EDM
            const wave = isChristmas ? 'sine' : 'sawtooth';
            const padVol = isChristmas ? 0.15 : 0.05; // Slightly louder pad for warmth
            
            SoundManager.playPadNote(ctx, dest, chordRoot, time, 2.0, wave, padVol);
            SoundManager.playPadNote(ctx, dest, chordRoot * Math.pow(2, intervals[1]/12), time, 2.0, wave, padVol);
            if (isBuild || isChristmas) { // Full chords for Christmas
                 SoundManager.playPadNote(ctx, dest, chordRoot * Math.pow(2, (intervals[2]+3)/12), time, 2.0, wave, padVol);
            }
        }
    }

    // --- INSTRUMENTS (Context Agnostic) ---

    private static playKick(ctx: BaseAudioContext, dest: AudioNode, time: number, vol: number = 0.8) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.setValueAtTime(150, time);
        osc.frequency.exponentialRampToValueAtTime(0.01, time + 0.5);
        gain.gain.setValueAtTime(vol, time);
        gain.gain.exponentialRampToValueAtTime(0.01, time + 0.5);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + 0.5);
    }

    private static playSnare(ctx: BaseAudioContext, dest: AudioNode, time: number) {
        // Create noise on the fly for offline context compatibility
        const bufferSize = ctx.sampleRate * 0.5;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1500;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.4, time);
        gain.gain.exponentialRampToValueAtTime(0.01, time + 0.2);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        source.start(time);
        source.stop(time + 0.25);
    }

    private static playHiHat(ctx: BaseAudioContext, dest: AudioNode, time: number) {
        const bufferSize = ctx.sampleRate * 0.2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 8000;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.2, time);
        gain.gain.exponentialRampToValueAtTime(0.01, time + 0.05);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        source.start(time);
        source.stop(time + 0.1);
    }

    private static playCrash(ctx: BaseAudioContext, dest: AudioNode, time: number) {
        const bufferSize = ctx.sampleRate * 2.0;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 2000;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.5, time);
        gain.gain.exponentialRampToValueAtTime(0.01, time + 1.5);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        source.start(time);
        source.stop(time + 2.0);
    }

    private static playSleighBell(ctx: BaseAudioContext, dest: AudioNode, time: number) {
        // Create a jingle effect by layering multiple noise bursts slightly offset
        // Added Highpass filter for crisper sound
        const offsets = [0, 0.01, 0.02, 0.03, 0.04];
        const bufferSize = ctx.sampleRate * 0.2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

        offsets.forEach((offset, idx) => {
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            const filter = ctx.createBiquadFilter();
            filter.type = 'highpass';
            filter.frequency.value = 4000;
            
            const filter2 = ctx.createBiquadFilter();
            filter2.type = 'peaking';
            filter2.frequency.value = 6000 + (idx * 500);
            filter2.Q.value = 5;
            filter2.gain.value = 10;
            
            const gain = ctx.createGain();
            // Short, sharp hit
            gain.gain.setValueAtTime(0, time + offset);
            gain.gain.linearRampToValueAtTime(0.12, time + offset + 0.005);
            gain.gain.exponentialRampToValueAtTime(0.01, time + offset + 0.1);

            source.connect(filter);
            filter.connect(filter2);
            filter2.connect(gain);
            gain.connect(dest);
            source.start(time + offset);
            source.stop(time + offset + 0.15);
        });
    }

    private static playBell(ctx: BaseAudioContext, dest: AudioNode, freq: number, time: number, duration: number, vol: number) {
        // Main tone
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, time);
        
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, time + duration); // Long decay for bells

        osc.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + duration + 0.1);

        // Overtone 1 (Chime effect - ~2.5x)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 2.5, time); 
        
        gain2.gain.setValueAtTime(0, time);
        gain2.gain.linearRampToValueAtTime(vol * 0.4, time + 0.01);
        gain2.gain.exponentialRampToValueAtTime(0.001, time + duration * 0.6);

        osc2.connect(gain2);
        gain2.connect(dest);
        osc2.start(time);
        osc2.stop(time + duration + 0.1);

        // Overtone 2 (High sparkle - ~4x)
        const osc3 = ctx.createOscillator();
        const gain3 = ctx.createGain();
        osc3.type = 'sine';
        osc3.frequency.setValueAtTime(freq * 4.2, time); 
        
        gain3.gain.setValueAtTime(0, time);
        gain3.gain.linearRampToValueAtTime(vol * 0.2, time + 0.01);
        gain3.gain.exponentialRampToValueAtTime(0.001, time + duration * 0.4);

        osc3.connect(gain3);
        gain3.connect(dest);
        osc3.start(time);
        osc3.stop(time + duration + 0.1);
    }
    
    private static playChime(ctx: BaseAudioContext, dest: AudioNode, time: number, freq: number) {
        // Slower attack long glissando bell
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, time);
        
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(0.4, time + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 3.0);
        
        osc.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + 3.0);
    }

    private static playNote(ctx: BaseAudioContext, dest: AudioNode, freq: number, time: number, duration: number, type: OscillatorType, vol: number) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, time);
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.01, time + duration);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + duration + 0.1);
    }

    private static playPadNote(ctx: BaseAudioContext, dest: AudioNode, freq: number, time: number, duration: number, type: OscillatorType = 'sawtooth', vol: number = 0.05) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, time);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(400, time);
        filter.frequency.linearRampToValueAtTime(800, time + duration/2);
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.5); 
        gain.gain.linearRampToValueAtTime(0, time + duration); 
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + duration);
    }

    // --- PUBLIC MUSIC CONTROLS ---

    public static startMusic() {
        if (SoundManager.isPlayingMusic) return; // already marked as playing
        SoundManager.isPlayingMusic = true;
        SoundManager.startBuffer();
    }

    private static startBuffer() {
        if (!SoundManager.audioContext || !SoundManager.musicGain) return;

        let bufferToPlay: AudioBuffer | null = null;
        let duration = 0;

        if (SoundManager.currentTheme === 'christmas') {
            bufferToPlay = SoundManager.christmasMusicBuffer;
            duration = SoundManager.christmasMusicDuration;
            
            if (!bufferToPlay && !SoundManager.isRenderingChristmas) {
                // If not ready and not rendering, render it
                SoundManager.renderMusicLoop('christmas');
                return;
            }
        } else {
            bufferToPlay = SoundManager.defaultMusicBuffer;
            duration = SoundManager.defaultMusicDuration;

            if (!bufferToPlay && !SoundManager.isRenderingDefault) {
                SoundManager.renderMusicLoop('default');
                return;
            }
        }
        
        if (!bufferToPlay) return; // Wait for rendering to finish (it will call startBuffer)

        // Stop previous if exists
        if (SoundManager.musicSource) {
            try { 
                SoundManager.musicSource.stop(); 
                SoundManager.musicSource.disconnect();
            } catch(e){}
        }

        const source = SoundManager.audioContext.createBufferSource();
        source.buffer = bufferToPlay;
        source.loop = true;
        // Loop exactly at the musical duration, ignoring the reverb tail in the buffer for the next loop start
        source.loopStart = 0;
        source.loopEnd = duration;
        
        source.connect(SoundManager.musicGain);
        source.start(0);
        SoundManager.musicSource = source;
    }

    public static stopMusic() {
        SoundManager.isPlayingMusic = false;
        if (SoundManager.musicSource) {
            try {
                SoundManager.musicSource.stop();
                SoundManager.musicSource.disconnect();
            } catch(e) {}
            SoundManager.musicSource = null;
        }
    }

    public static setMusicVolume(volume: number) {
        if (SoundManager.musicGain && SoundManager.audioContext) {
            const t = SoundManager.audioContext.currentTime;
            SoundManager.musicGain.gain.setTargetAtTime(volume, t, 0.5);
        }
    }

    public toggleMusic() {
        if (SoundManager.isPlayingMusic) SoundManager.stopMusic();
        else SoundManager.startMusic();
        return SoundManager.isPlayingMusic;
    }

    // --- CONTINUOUS SOUNDS (Instance Methods) ---

    private setupContinuousSounds() {
        const ctx = SoundManager.audioContext;
        const master = SoundManager.masterGain;
        if (!ctx || !master) return;

        // --- ENGINE ---
        this.engineOsc = ctx.createOscillator();
        this.engineOsc.type = 'sawtooth';
        this.engineOsc.frequency.value = 60;
        const engineFilter = ctx.createBiquadFilter();
        engineFilter.type = 'lowpass';
        engineFilter.frequency.value = 400;
        this.engineGain = ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineOsc.connect(engineFilter);
        engineFilter.connect(this.engineGain);
        this.engineGain.connect(master);
        this.engineOsc.start();

        // --- WIND (In Air) ---
        const whiteBuffer = SoundManager.bufferCache.get('white');
        if (whiteBuffer) {
            this.windSource = ctx.createBufferSource();
            this.windSource.buffer = whiteBuffer;
            this.windSource.loop = true;
            const windFilter = ctx.createBiquadFilter();
            windFilter.type = 'bandpass';
            windFilter.frequency.value = 800;
            this.windGain = ctx.createGain();
            this.windGain.gain.value = 0;
            this.windSource.connect(windFilter);
            windFilter.connect(this.windGain);
            this.windGain.connect(master);
            this.windSource.start();
        }

        // --- TIRES (On Ground) ---
        const brownBuffer = SoundManager.bufferCache.get('brown');
        if (brownBuffer) {
            this.tireSource = ctx.createBufferSource();
            this.tireSource.buffer = brownBuffer;
            this.tireSource.loop = true;
            this.tireGain = ctx.createGain();
            this.tireGain.gain.value = 0;
            this.tireSource.connect(this.tireGain);
            this.tireGain.connect(master);
            this.tireSource.start();
        }
    }
  
    public resume() {
      const ctx = SoundManager.audioContext;
      if (!ctx) {
          SoundManager.init();
          return;
      }
      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        ctx.resume();
      }
      if (!this.isInitialized) {
          this.setupContinuousSounds();
          this.isInitialized = true;
      }
      if (!SoundManager.isPlayingMusic) {
          SoundManager.startMusic();
      }
    }

    public updateContinuous(speedRatio: number, isGrounded: boolean, isGasPressed: boolean) {
        const ctx = SoundManager.audioContext;
        if (!ctx || !this.isInitialized) return;
        const t = ctx.currentTime;
        const speed = Math.max(0, Math.min(1, Math.abs(speedRatio)));

        if (this.engineOsc && this.engineGain) {
            const targetFreq = 80 + (speed * 220) + (isGasPressed ? 50 : 0);
            this.engineOsc.frequency.setTargetAtTime(targetFreq, t, 0.1);
            const targetGain = 0.01 + (speed * 0.03) + (isGasPressed ? 0.02 : 0);
            this.engineGain.gain.setTargetAtTime(targetGain, t, 0.1);
        }

        if (this.tireGain) {
            const tireVol = isGrounded && speed > 0.1 ? Math.min(0.05, speed * 0.05) : 0;
            this.tireGain.gain.setTargetAtTime(tireVol, t, 0.1);
        }

        if (this.windGain) {
            let windVol = speed * 0.015; 
            if (!isGrounded) windVol += 0.01; 
            if (speed < 0.1) windVol = 0;
            this.windGain.gain.setTargetAtTime(windVol, t, 0.2);
        }
    }

    public stopContinuous() {
        const ctx = SoundManager.audioContext;
        if (!ctx || !this.isInitialized) return;
        const t = ctx.currentTime;

        if (this.engineGain) {
            this.engineGain.gain.cancelScheduledValues(t);
            this.engineGain.gain.setValueAtTime(0, t);
            this.engineGain.disconnect();
        }
        if (this.windGain) {
            this.windGain.gain.cancelScheduledValues(t);
            this.windGain.gain.setValueAtTime(0, t);
            this.windGain.disconnect();
        }
        if (this.tireGain) {
            this.tireGain.gain.cancelScheduledValues(t);
            this.tireGain.gain.setValueAtTime(0, t);
            this.tireGain.disconnect();
        }
        
        if (this.engineOsc) { try { this.engineOsc.stop(); this.engineOsc.disconnect(); } catch(e){} }
        if (this.windSource) { try { this.windSource.stop(); this.windSource.disconnect(); } catch(e){} }
        if (this.tireSource) { try { this.tireSource.stop(); this.tireSource.disconnect(); } catch(e){} }
        
        this.engineOsc = null;
        this.windSource = null;
        this.tireSource = null;
        this.engineGain = null;
        this.windGain = null;
        this.tireGain = null;
        
        this.isInitialized = false;
    }
  
    public playCoinSound() {
      if (!SoundManager.audioContext) SoundManager.init();
      const ctx = SoundManager.audioContext;
      const master = SoundManager.masterGain;
      if (!ctx || !master) return;
  
      const now = Date.now();
      if (now - this.lastCoinTime > 2000) {
        this.coinStep = 0;
      }
      this.lastCoinTime = now;
  
      const scale = [2093.00, 2349.32, 2637.02, 2793.83, 3135.96, 3520.00, 3951.07, 4186.01]; 
      const frequency = scale[this.coinStep % scale.length];
      
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
  
      osc.type = 'sine'; 
      osc.frequency.setValueAtTime(frequency, ctx.currentTime);
  
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.2, ctx.currentTime + 0.02); 
      gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.3);
  
      osc.connect(gain);
      gain.connect(master);
  
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
  
      this.coinStep++;
    }
}
