"""Multi source fact acquisition thin node (first gate).

The package implements the five operations describe_capabilities, plan,
resolve, qualify and export over three fact types (document, membership,
daily) with per field use qualification, a content addressed raw store, an
append only attempt log, page cursor resume, limited retry and a circuit
breaker.
"""

__version__ = '1.0.0'
