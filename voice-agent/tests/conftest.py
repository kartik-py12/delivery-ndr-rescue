import sys
from pathlib import Path

# Tests import the worker modules from the voice-agent directory.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
