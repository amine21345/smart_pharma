import numpy as np


def mae(actual, predicted) -> float:
    """Mean Absolute Error, in units sold."""
    a, p = np.asarray(actual, float), np.asarray(predicted, float)
    return float(np.mean(np.abs(a - p)))


def wape(actual, predicted) -> float:
    """Weighted Absolute Percentage Error: sum|error| / sum(actual). NaN if no sales."""
    a, p = np.asarray(actual, float), np.asarray(predicted, float)
    total = np.sum(np.abs(a))
    return float(np.sum(np.abs(a - p)) / total) if total else float("nan")
