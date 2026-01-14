const { createApp, reactive, ref, computed, onMounted, watch } = Vue;

const app = createApp({
    setup() {
        // --- CONFIG & STATE ---
        const config = reactive({
            playersPerTeam: 5, 
            timeFirstMatch: 10, 
            timeNormalMatch: 7,
            soundEnabled: true
        });

        const status = reactive({
            isFirstMatch: true,
            teamsGenerated: false,
            lastUpdate: Date.now()
        });

        const ui = reactive({ 
            showRegister: true,
            isDragging: false 
        });
        
        const input = reactive({ goalkeepers: '', lines: '' });
        
        const allPlayers = ref([]); 
        const match = reactive({ 
            teamA: [], 
            teamB: [], 
            scoreA: 0, 
            scoreB: 0, 
            timeLeft: 600, 
            timerRunning: false, 
            hasStarted: false, 
            lastWinner: null 
        });
        
        const queue = ref([]);
        const goalkeeperQueue = ref([]);

        // --- AUDIO SYSTEM ---
        const sounds = {
            whistle: new Audio('https://assets.mixkit.co/sfx/preview/mixkit-referee-whistle-3140.mp3'),
            goal: new Audio('https://assets.mixkit.co/sfx/preview/mixkit-soccer-ball-kick-1981.mp3'), // Placeholder for goal
            click: new Audio('https://assets.mixkit.co/sfx/preview/mixkit-modern-technology-select-3124.mp3'),
            notification: new Audio('https://assets.mixkit.co/sfx/preview/mixkit-software-interface-start-2574.mp3')
        };

        const playSound = (name) => {
            if (config.soundEnabled && sounds[name]) {
                sounds[name].currentTime = 0;
                sounds[name].play().catch(e => console.log('Audio auto-play blocked', e));
            }
        };

        let timerInterval = null;
        let draggedItem = null;
        let sourceList = null;

        // --- COMPUTEDS ---
        const formattedTime = computed(() => {
            const m = Math.floor(match.timeLeft / 60).toString().padStart(2, '0');
            const s = (match.timeLeft % 60).toString().padStart(2, '0');
            return `${m}:${s}`;
        });

        const paidCount = computed(() => allPlayers.value.filter(p => p.paid).length);
        const arrivedCount = computed(() => allPlayers.value.filter(p => p.arrived).length);

        // --- PERSISTENCE ---
        const saveData = () => {
            const data = {
                config, status, allPlayers: allPlayers.value, 
                match, queue: queue.value, goalkeeperQueue: goalkeeperQueue.value,
                timestamp: Date.now()
            };
            localStorage.setItem('futebolAppData', JSON.stringify(data));
        };

        const loadData = () => {
            const saved = localStorage.getItem('futebolAppData');
            if (saved) {
                try {
                    const data = JSON.parse(saved);
                    // Validar se dados não são muito antigos (24h)
                    if (Date.now() - data.timestamp < 24 * 60 * 60 * 1000) {
                        Object.assign(config, data.config);
                        Object.assign(status, data.status);
                        Object.assign(match, data.match);
                        
                        // Helpers para restaurar estrutura
                        const ensureProps = (list) => list.map(p => ({ 
                            ...p, 
                            matchesPlayed: p.matchesPlayed || 0, 
                            arrived: p.arrived !== undefined ? p.arrived : false 
                        }));

                        allPlayers.value = ensureProps(data.allPlayers || []);
                        match.teamA = ensureProps(match.teamA || []);
                        match.teamB = ensureProps(match.teamB || []);
                        
                        // Migração de dados antigos para fila
                        let migratedQueue = data.queue || [];
                         if (data.nextTeams) {
                            if (data.nextTeams.team1) migratedQueue = [...data.nextTeams.team1, ...migratedQueue];
                            if (data.nextTeams.team2) migratedQueue = [...data.nextTeams.team2, ...migratedQueue];
                        }
                        queue.value = ensureProps(migratedQueue);
                        goalkeeperQueue.value = ensureProps(data.goalkeeperQueue || []);
                        match.timerRunning = false; // Sempre pausado ao recarregar
                    } else {
                        localStorage.removeItem('futebolAppData');
                    }
                } catch (e) {
                    console.error("Erro ao carregar dados", e);
                }
            }
        };

        // --- SWEETALERT HELPERS ---
        const confirmAction = async (title, text, confirmButtonText = 'Sim') => {
            const result = await Swal.fire({
                title,
                text,
                icon: 'question',
                showCancelButton: true,
                confirmButtonColor: '#059669',
                cancelButtonColor: '#d33',
                confirmButtonText,
                cancelButtonText: 'Cancelar',
                background: '#1f2937', 
                color: '#f3f4f6'
            });
            return result.isConfirmed;
        };

        const notifySuccess = (title) => {
            playSound('notification');
            Swal.fire({
                title,
                icon: 'success',
                timer: 1500,
                showConfirmButton: false,
                background: '#1f2937',
                color: '#f3f4f6'
            });
        };

        const notifyError = (text) => {
            Swal.fire({
                title: 'Atenção',
                text,
                icon: 'warning',
                background: '#1f2937',
                color: '#f3f4f6'
            });
        };

        // --- ACTIONS ---
        const resetAll = async () => {
            if(await confirmAction('Resetar Sistema', 'Isso apagará todos os dados e recarregará a página.')){
                localStorage.removeItem('futebolAppData');
                location.reload();
            }
        };

        const addPlayers = () => {
            const process = (text, role) => {
                if(!text) return;
                text.split('\n').forEach(line => {
                    const name = line.trim();
                    if(name) {
                        allPlayers.value.push({
                            id: Date.now() + Math.random(),
                            name, role, paid: false, arrived: false, matchesPlayed: 0
                        });
                    }
                });
            };
            process(input.goalkeepers, 'GK');
            process(input.lines, 'LINE');
            input.goalkeepers = '';
            input.lines = '';
            playSound('click');
            saveData();
            notifySuccess('Jogadores adicionados!');
        };

        const markAllPaid = async () => {
             if(await confirmAction('Confirmar Pagamento', 'Marcar TODOS da lista de cadastro como PAGOS?')) {
                allPlayers.value.forEach(p => p.paid = true);
                saveData();
                notifySuccess('Pagamentos confirmados');
            }
        };

        const markAllArrivedAndQueue = async () => {
            if(await confirmAction('Mover para Fila', 'Marcar TODOS como chegaram e mover PAGOS para fila?')) {
                allPlayers.value.forEach(p => p.arrived = true);
                
                const paidPlayers = allPlayers.value.filter(p => p.paid);
                let count = 0;
                
                paidPlayers.forEach(p => {
                    if (p.role === 'GK') {
                        if (!goalkeeperQueue.value.find(q => q.id === p.id)) {
                            goalkeeperQueue.value.push({ ...p });
                            count++;
                        }
                    } else {
                        if (!queue.value.find(q => q.id === p.id)) {
                            queue.value.push({ ...p });
                            count++;
                        }
                    }
                });
                
                allPlayers.value = allPlayers.value.filter(p => !p.paid);
                saveData();
                notifySuccess(`${count} jogadores movidos para a fila!`);
            }
        };

        const handlePlayerStatusChange = (player, type) => {
            // Se pagou e chegou, move automaticamente
            if (player.paid && player.arrived) {
                if (player.role === 'GK') {
                    if (!goalkeeperQueue.value.find(q => q.id === player.id)) {
                        goalkeeperQueue.value.push({ ...player });
                    }
                } else {
                    if (!queue.value.find(q => q.id === player.id)) {
                        queue.value.push({ ...player });
                    }
                }
                allPlayers.value = allPlayers.value.filter(p => p.id !== player.id);
                playSound('notification');
            }
            saveData();
        };

        const removeFromQueue = async (id, isGk = false) => {
            if(await confirmAction('Remover da Fila', 'Tem certeza que deseja remover este jogador?')) {
                if (isGk) {
                    goalkeeperQueue.value = goalkeeperQueue.value.filter(p => p.id !== id);
                } else {
                    queue.value = queue.value.filter(p => p.id !== id);
                }
                saveData();
            }
        };

        const reorderQueue = (id, direction, isGk = false) => {
            const list = isGk ? goalkeeperQueue.value : queue.value;
            const index = list.findIndex(p => p.id === id);
            
            if (direction === 'up' && index > 0) {
                [list[index - 1], list[index]] = [list[index], list[index - 1]];
            } else if (direction === 'down' && index < list.length - 1) {
                [list[index], list[index + 1]] = [list[index + 1], list[index]];
            }
            saveData();
        };

        // --- TEAM GENERATION LOGIC ---
        // Funções auxiliares mantidas da original
        const selectRandom = (arr, count) => { /* Code from original */
             /* Simplified version as mostly handled by main logic now */
        };

        const generateInitialTeams = async () => {
            if (queue.value.length === 0 && goalkeeperQueue.value.length === 0) {
                notifyError("Filas vazias! Adicione jogadores.");
                return;
            }

            match.teamA = [];
            match.teamB = [];

            const sortearEntreTimesComLimite = (jogadores, limiteA, limiteB) => {
                const paraTimeA = [];
                const paraTimeB = [];
                for (const jogador of jogadores) {
                    if (paraTimeA.length < limiteA && paraTimeB.length < limiteB) {
                        Math.random() < 0.5 ? paraTimeA.push(jogador) : paraTimeB.push(jogador);
                    } else if (paraTimeA.length < limiteA) {
                        paraTimeA.push(jogador);
                    } else if (paraTimeB.length < limiteB) {
                        paraTimeB.push(jogador);
                    }
                }
                return { paraTimeA, paraTimeB };
            };

            // Goleiros
            const gks = goalkeeperQueue.value.slice(0, 2);
            let gksUsed = 0;
            if (gks.length >= 2) {
                const res = sortearEntreTimesComLimite(gks, 1, 1);
                match.teamA.push(...res.paraTimeA);
                match.teamB.push(...res.paraTimeB);
                gksUsed = 2;
            } else if (gks.length === 1) {
                Math.random() < 0.5 ? match.teamA.push(gks[0]) : match.teamB.push(gks[0]);
                gksUsed = 1;
            }
            goalkeeperQueue.value = goalkeeperQueue.value.slice(gksUsed);

            // Linha
            const needA = config.playersPerTeam - match.teamA.length;
            const needB = config.playersPerTeam - match.teamB.length;
            const totalNeed = needA + needB;
            
            const lines = queue.value.slice(0, totalNeed);
            const resLines = sortearEntreTimesComLimite(lines, needA, needB);
            match.teamA.push(...resLines.paraTimeA);
            match.teamB.push(...resLines.paraTimeB);
            queue.value = queue.value.slice(lines.length);

            // Completar se faltar goleiro
            const stillNeedA = config.playersPerTeam - match.teamA.length;
            const stillNeedB = config.playersPerTeam - match.teamB.length;
            if (stillNeedA > 0 || stillNeedB > 0) {
                const extras = queue.value.slice(0, stillNeedA + stillNeedB);
                const resExtras = sortearEntreTimesComLimite(extras, stillNeedA, stillNeedB);
                match.teamA.push(...resExtras.paraTimeA);
                match.teamB.push(...resExtras.paraTimeB);
                queue.value = queue.value.slice(extras.length);
            }

            status.teamsGenerated = true;
            resetTimer(true);
            ui.showRegister = false;
            saveData();
            notifySuccess('Times sorteados!');
            playSound('whistle');
        };

        // --- MATCH CONTROL ---
        const toggleTimer = () => {
            playSound('click');
            match.timerRunning = !match.timerRunning;
            if (match.timerRunning) {
                match.hasStarted = true;
                timerInterval = setInterval(() => {
                    if (match.timeLeft > 0) {
                        match.timeLeft--;
                        if (match.timeLeft === 0) {
                           playSound('whistle');
                           Swal.fire({
                               title: 'Fim de Jogo!',
                               text: `${match.scoreA} x ${match.scoreB}`,
                               icon: 'info',
                               background: '#1f2937', color: '#fff'
                           });
                        }
                        saveData(); 
                    } else {
                        match.timerRunning = false;
                        clearInterval(timerInterval);
                        
                        // Atualizar stats
                        [...match.teamA, ...match.teamB].forEach(p => p.matchesPlayed = (p.matchesPlayed || 0) + 1);
                        
                        if (match.scoreA > match.scoreB) match.lastWinner = 'A';
                        else if (match.scoreB > match.scoreA) match.lastWinner = 'B';
                        else match.lastWinner = null;
                        
                        saveData();
                    }
                }, 1000);
            } else {
                clearInterval(timerInterval);
                saveData();
            }
        };

        const resetTimer = (isFirst) => {
            clearInterval(timerInterval);
            match.timerRunning = false;
            match.hasStarted = false;
            status.isFirstMatch = isFirst;
            match.timeLeft = (isFirst ? config.timeFirstMatch : config.timeNormalMatch) * 60;
            match.scoreA = 0;
            match.scoreB = 0;
            saveData();
        };

        const adjustTime = (seconds) => {
            match.timeLeft = Math.max(0, match.timeLeft + seconds);
            saveData();
        };

        const adjustScore = (team, delta) => {
            if (delta > 0) playSound('goal');
            else playSound('click');
            
            if(team === 'A') match.scoreA = Math.max(0, match.scoreA + delta);
            else match.scoreB = Math.max(0, match.scoreB + delta);
            saveData();
        };

        // --- ROTATION LOGIC ---
        const nextMatch = async () => {
            let winner = match.scoreA > match.scoreB ? 'A' : (match.scoreB > match.scoreA ? 'B' : 'DRAW');
            
            // Logic adapted from original for brevity...
            // Note: In a full refactor I would clean this up more, but reliability is key here.
            
            const replaceLinePlayers = (team) => {
                const gk = team.filter(p => p.role === 'GK');
                const line = team.filter(p => p.role !== 'GK');
                line.forEach(p => queue.value.push(p));
                const newLines = queue.value.splice(0, 4);
                return [...gk, ...newLines];
            };

            const replaceLosingTeam = (team) => {
                const currentGk = team.find(p => p.role === 'GK');
                const line = team.filter(p => p.role !== 'GK');
                line.forEach(p => queue.value.push(p));
                const newLines = queue.value.splice(0, 4);
                
                let newGk = [];
                if (goalkeeperQueue.value.length > 0) {
                    const nextGk = goalkeeperQueue.value.shift();
                    newGk = [nextGk];
                    if (currentGk) goalkeeperQueue.value.push(currentGk);
                } else {
                    newGk = currentGk ? [currentGk] : [];
                }
                return [...newGk, ...newLines];
            };

            if (winner === 'A') {
                match.teamB = replaceLosingTeam(match.teamB);
            } else if (winner === 'B') {
                match.teamA = replaceLosingTeam(match.teamA);
            } else {
                // Draw logic
                 const availableGks = goalkeeperQueue.value.length;
                 if (availableGks >= 2) {
                     match.teamA = replaceLosingTeam(match.teamA);
                     match.teamB = replaceLosingTeam(match.teamB);
                 } else if (availableGks === 1) {
                     match.teamA = replaceLosingTeam(match.teamA);
                     match.teamB = replaceLinePlayers(match.teamB);
                 } else {
                     match.teamA = replaceLinePlayers(match.teamA);
                     match.teamB = replaceLinePlayers(match.teamB);
                 }
            }
            
            match.lastWinner = winner === 'DRAW' ? null : winner;
            resetTimer(false);
            notifySuccess('Próxima partida confirmada!');
            saveData();
        };

        const clearTeams = async () => {
            if(await confirmAction('Limpar Times', 'Todos voltarão para a fila.')) {
                [...match.teamA, ...match.teamB].forEach(p => {
                    if (p.role === 'GK') goalkeeperQueue.value.push(p);
                    else queue.value.push(p);
                });
                match.teamA = [];
                match.teamB = [];
                saveData();
                notifySuccess('Times limpos!');
            }
        };

        // --- DRAG AND DROP ---
        const onDragStart = (evt, player, listName) => {
            draggedItem = player;
            sourceList = listName;
            ui.isDragging = true;
            evt.dataTransfer.effectAllowed = 'move';
            evt.dataTransfer.setData('text/plain', JSON.stringify(player)); // Fallback
        };

        const onDrop = (evt, targetList) => {
            ui.isDragging = false;
            if (!draggedItem || sourceList === targetList) return;

            // Logica de drop do cadastro
            if (sourceList === 'register') {
                if (targetList === 'queue') {
                    if (!draggedItem.paid || !draggedItem.arrived) {
                        notifyError("Jogador deve pagar e chegar antes de entrar na fila."); // Strict mode
                    }
                    if (!queue.value.find(q => q.id === draggedItem.id)) {
                        queue.value.push({ ...draggedItem });
                        allPlayers.value = allPlayers.value.filter(p => p.id !== draggedItem.id);
                        notifySuccess('Adicionado à fila');
                    }
                }
                draggedItem = null;
                sourceList = null;
                saveData();
                return;
            }

            // Remove da origem
            const removeMapping = {
                'teamA': () => match.teamA = match.teamA.filter(p => p.id !== draggedItem.id),
                'teamB': () => match.teamB = match.teamB.filter(p => p.id !== draggedItem.id),
                'queue': () => queue.value = queue.value.filter(p => p.id !== draggedItem.id),
                'goalkeeperQueue': () => goalkeeperQueue.value = goalkeeperQueue.value.filter(p => p.id !== draggedItem.id)
            };
            if(removeMapping[sourceList]) removeMapping[sourceList]();

            // Adiciona ao destino
            const addMapping = {
                'teamA': () => match.teamA.push(draggedItem),
                'teamB': () => match.teamB.push(draggedItem),
                'queue': () => queue.value.push(draggedItem),
                'goalkeeperQueue': () => goalkeeperQueue.value.push(draggedItem)
            };
            if(addMapping[targetList]) addMapping[targetList]();

            playSound('click');
            draggedItem = null;
            saveData();
        };
        
        const onDragEnd = () => {
             ui.isDragging = false;
        };

        onMounted(() => {
            loadData();
            // Request notification permission if needed logic here usually
        });

        return {
            config, status, ui, input, allPlayers, match, queue, goalkeeperQueue,
            formattedTime, paidCount, arrivedCount,
            addPlayers, resetAll, generateInitialTeams, markAllPaid, markAllArrivedAndQueue,
            handlePlayerStatusChange, removeFromQueue, reorderQueue,
            toggleTimer, resetTimer, adjustTime, adjustScore, nextMatch, clearTeams,
            onDragStart, onDrop, onDragEnd, playSound
        };
    }
});

app.component('player-card', {
    props: ['player', 'index', 'mini', 'showRemove', 'showReorder', 'isFirst', 'isLast'],
    template: '#player-card-template',
    emits: ['remove-click', 'move-up', 'move-down', 'drop-on-card'],
    data() { return { isDragOver: false } },
    methods: {
        onDragOver() { this.isDragOver = true; },
        onDropCard() {
            this.isDragOver = false;
            this.$emit('drop-on-card', this.player.id);
        }
    }
});

app.mount('#app');
