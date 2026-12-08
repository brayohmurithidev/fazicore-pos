from sqlalchemy import Numeric

# Stock and sale quantities: up to 3 decimals so kg / litre / metre sales work.
# Returned as float; whole numbers stay whole in API output (see schemas/qty.py).
QTY = Numeric(12, 3, asdecimal=False)
