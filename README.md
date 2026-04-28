# Claw Machine Simulator

A physics-based 3D claw machine arcade game built with Babylon.js and Havok Physics.

## Quick Start

```bash
python -m http.server 8000
```

Open http://localhost:8000 in your browser.

## Controls

- **WASD** - Move claw
- **Space** - Lower string
- **Ctrl** - Raise string  
- **G** - Grip
- **Mouse** - Rotate camera
- **Scroll** - Zoom

## How to Play

1. Move the claw over the object
2. Lower the string to position fingers around it
3. Squeeze (hold G) to grip via friction
4. Slowly raise string to lift
5. Get it to the top to win

## Features

- Realistic physics with friction-based gripping
- 3-fingered gripper
- Works on desktop and mobile
- No backend required (100% client-side)
- MIT licensed

## License

MIT

Monitor win rate:
```bash
python train.py --evaluate models/claw_policy_final --eval-episodes 100
```

## API Reference

See [docs/API.md](docs/API.md) for complete HTTP API documentation.

Key endpoints:
- `POST /init` - Initialize simulator
- `POST /step` - Execute simulation step
- `POST /reset` - Reset episode
- `GET /state` - Get current state
- `POST /update-params` - Adjust physics parameters

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed system design.

## Advanced Usage

### Custom Reward Functions

Modify `calculateReward()` in `simulator.js` to adjust training signals.

### Different RL Algorithms

Swap PPO for other Stable-Baselines3 algorithms:
- `DQN` - Discrete actions
- `SAC` - Soft Actor-Critic (for continuous control)
- `TD3` - Twin Delayed DDPG

### Parallelized Training

Use `SubprocVecEnv` in `train.py` to spawn multiple simulators:

```python
from stable_baselines3.common.vec_env import SubprocVecEnv

def make_env():
    return ClawMachineEnv(...)

env = SubprocVecEnv([make_env for _ in range(4)])
model = PPO("MlpPolicy", env)
```

## Troubleshooting

### Simulator connection error
- Ensure simulator server is running: `npm run simulator`
- Check URL matches configuration (default: `http://localhost:3000`)

### Training stalls
- Increase learning rate slightly: `--lr 2e-3`
- Check if reward signal is too sparse (tune reward function)
- Verify observations are normalizing properly

### Model not improving
- Check physics parameters (difficulty too hard?)
- Visualize a training episode with `--render`
- Reduce learning rate to stabilize training

## Future Enhancements

- [ ] Browser-based visualization during training
- [ ] Multi-agent racing / competitive training
- [ ] Curriculum learning (progressive difficulty)
- [ ] Policy distillation to TensorFlow.js
- [ ] WebGL/WebGPU physics for in-browser training
- [ ] Procedural object generation
- [ ] Real physical arcade integration

## License

MIT

## Contact

Built with ❤️ for arcade excellence.

---

**Next Steps:**
1. Start the simulator: `npm run simulator`
2. Start training: `cd training && python train.py`
3. Check [docs/TRAINING.md](docs/TRAINING.md) for detailed training walkthrough
