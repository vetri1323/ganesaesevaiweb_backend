const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const admin = require('../middleware/admin');
const { Sale, validateSale } = require('../models/Sale');
const { Customer } = require('../models/Customer');
const { User } = require('../models/User');

// Get all sales with filtering and pagination
router.get('/', [auth], async (req, res) => {
  try {
    const { 
      page = 1, 
      limit = 10, 
      sortBy = 'date', 
      sortOrder = 'desc',
      status,
      paymentStatus,
      customer,
      startDate,
      endDate,
      search
    } = req.query;

    const query = {};
    
    // Apply filters
    if (status) query.status = status;
    if (paymentStatus) query.paymentStatus = paymentStatus;
    if (customer) query.customer = customer;
    
    // Date range filter
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const endOfDay = new Date(endDate);
        endOfDay.setHours(23, 59, 59, 999);
        query.date.$lte = endOfDay;
      }
    }

    // Search in invoice number or customer name
    if (search) {
      query.$or = [
        { invoiceNumber: { $regex: search, $options: 'i' } },
        { 'customerDetails.name': { $regex: search, $options: 'i' } }
      ];
    }

    // Execute query with pagination
    const sales = await Sale.find(query)
      .populate('customer', 'name phone email')
      .populate('createdBy', 'name')
      .sort({ [sortBy]: sortOrder === 'asc' ? 1 : -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .lean();

    // Get total count for pagination
    const count = await Sale.countDocuments(query);

    res.json({
      data: sales,
      totalPages: Math.ceil(count / limit),
      currentPage: page,
      totalItems: count
    });
  } catch (error) {
    console.error('Error fetching sales:', error);
    res.status(500).json({ message: 'Error fetching sales data' });
  }
});

// Get single sale by ID
router.get('/:id', [auth], async (req, res) => {
  try {
    const sale = await Sale.findById(req.params.id)
      .populate('customer', 'name phone email address')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');
      
    if (!sale) return res.status(404).json({ message: 'Sale not found' });
    
    res.json(sale);
  } catch (error) {
    console.error('Error fetching sale:', error);
    res.status(500).json({ message: 'Error fetching sale data' });
  }
});

// Create new sale
router.post('/', [auth], async (req, res) => {
  try {
    const { error } = validateSale(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Check if customer exists
    const customer = await Customer.findById(req.body.customerId);
    if (!customer) return res.status(400).json({ message: 'Invalid customer' });

    // Calculate totals
    const subtotal = req.body.items.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
    const total = subtotal + (req.body.tax || 0) - (req.body.discount || 0);

    const sale = new Sale({
      ...req.body,
      customer: req.body.customerId,
      subtotal,
      total,
      createdBy: req.user._id
    });

    await sale.save();
    
    // Populate customer details for response
    await sale.populate('customer', 'name phone email');
    
    res.status(201).json(sale);
  } catch (error) {
    console.error('Error creating sale:', error);
    res.status(500).json({ message: 'Error creating sale' });
  }
});

// Update sale
router.put('/:id', [auth], async (req, res) => {
  try {
    const { error } = validateSale(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Check if sale exists
    let sale = await Sale.findById(req.params.id);
    if (!sale) return res.status(404).json({ message: 'Sale not found' });

    // Check if sale is editable (only draft sales can be edited)
    if (sale.status !== 'draft') {
      return res.status(400).json({ message: 'Only draft sales can be edited' });
    }

    // Update sale
    const updates = {
      ...req.body,
      updatedBy: req.user._id,
      updatedAt: Date.now()
    };

    sale = await Sale.findByIdAndUpdate(req.params.id, updates, { new: true })
      .populate('customer', 'name phone email')
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name');

    res.json(sale);
  } catch (error) {
    console.error('Error updating sale:', error);
    res.status(500).json({ message: 'Error updating sale' });
  }
});

// Delete sale (admin only)
router.delete('/:id', [auth, admin], async (req, res) => {
  try {
    const sale = await Sale.findByIdAndDelete(req.params.id);
    
    if (!sale) return res.status(404).json({ message: 'Sale not found' });
    
    res.json({ message: 'Sale deleted successfully' });
  } catch (error) {
    console.error('Error deleting sale:', error);
    res.status(500).json({ message: 'Error deleting sale' });
  }
});

// Update sale status
router.patch('/:id/status', [auth], async (req, res) => {
  try {
    const { status } = req.body;
    
    if (!['draft', 'completed', 'cancelled', 'refunded'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }
    
    const sale = await Sale.findByIdAndUpdate(
      req.params.id,
      { 
        status,
        updatedBy: req.user._id,
        updatedAt: Date.now() 
      },
      { new: true }
    );
    
    if (!sale) return res.status(404).json({ message: 'Sale not found' });
    
    res.json(sale);
  } catch (error) {
    console.error('Error updating sale status:', error);
    res.status(500).json({ message: 'Error updating sale status' });
  }
});

// Add payment to sale
router.post('/:id/payments', [auth], async (req, res) => {
  try {
    const { method, amount, reference } = req.body;
    
    if (!['cash', 'card', 'upi', 'bank_transfer', 'credit'].includes(method)) {
      return res.status(400).json({ message: 'Invalid payment method' });
    }
    
    if (typeof amount !== 'number' || amount <= 0) {
      return res.status(400).json({ message: 'Invalid amount' });
    }
    
    const sale = await Sale.findById(req.params.id);
    if (!sale) return res.status(404).json({ message: 'Sale not found' });
    
    // Add payment
    const payment = {
      method,
      amount,
      reference,
      status: 'completed',
      date: new Date()
    };
    
    sale.paymentDetails.push(payment);
    
    // Update payment status
    const totalPaid = sale.paymentDetails
      .filter(p => p.status === 'completed')
      .reduce((sum, p) => sum + p.amount, 0);
    
    if (totalPaid >= sale.total) {
      sale.paymentStatus = 'paid';
    } else if (totalPaid > 0) {
      sale.paymentStatus = 'partial';
    }
    
    await sale.save();
    
    res.status(201).json(sale);
  } catch (error) {
    console.error('Error adding payment:', error);
    res.status(500).json({ message: 'Error adding payment' });
  }
});

// Get sales summary
router.get('/summary/sales', [auth], async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    
    const match = {};
    if (startDate || endDate) {
      match.date = {};
      if (startDate) match.date.$gte = new Date(startDate);
      if (endDate) {
        const endOfDay = new Date(endDate);
        endOfDay.setHours(23, 59, 59, 999);
        match.date.$lte = endOfDay;
      }
    }
    
    const summary = await Sale.aggregate([
      { $match: match },
      { 
        $group: {
          _id: null,
          totalSales: { $sum: '$total' },
          totalItems: { $sum: 1 },
          avgSale: { $avg: '$total' },
          byStatus: { 
            $push: {
              status: '$status',
              amount: '$total'
            }
          },
          byPaymentStatus: {
            $push: {
              status: '$paymentStatus',
              amount: '$total'
            }
          }
        }
      },
      {
        $project: {
          _id: 0,
          totalSales: 1,
          totalItems: 1,
          avgSale: 1,
          byStatus: {
            $reduce: {
              input: '$byStatus',
              initialValue: [],
              in: {
                $let: {
                  vars: {
                    existing: {
                      $filter: {
                        input: '$$value',
                        as: 's',
                        cond: { $eq: ['$$s.status', '$$this.status'] }
                      }
                    }
                  },
                  in: {
                    $cond: {
                      if: { $gt: [{ $size: '$$existing' }, 0] },
                      then: {
                        $map: {
                          input: '$$value',
                          as: 's',
                          in: {
                            $cond: {
                              if: { $eq: ['$$s.status', '$$this.status'] },
                              then: {
                                status: '$$s.status',
                                count: { $add: [1, '$$s.count'] },
                                amount: { $add: ['$$s.amount', '$$this.amount'] }
                              },
                              else: '$$s'
                            }
                          }
                        }
                      },
                      else: {
                        $concatArrays: [
                          '$$value',
                          [{
                            status: '$$this.status',
                            count: 1,
                            amount: '$$this.amount'
                          }]
                        ]
                      }
                    }
                  }
                }
              }
            }
          },
          byPaymentStatus: {
            $reduce: {
              input: '$byPaymentStatus',
              initialValue: [],
              in: {
                $let: {
                  vars: {
                    existing: {
                      $filter: {
                        input: '$$value',
                        as: 'p',
                        cond: { $eq: ['$$p.status', '$$this.status'] }
                      }
                    }
                  },
                  in: {
                    $cond: {
                      if: { $gt: [{ $size: '$$existing' }, 0] },
                      then: {
                        $map: {
                          input: '$$value',
                          as: 'p',
                          in: {
                            $cond: {
                              if: { $eq: ['$$p.status', '$$this.status'] },
                              then: {
                                status: '$$p.status',
                                count: { $add: [1, '$$p.count'] },
                                amount: { $add: ['$$p.amount', '$$this.amount'] }
                              },
                              else: '$$p'
                            }
                          }
                        }
                      },
                      else: {
                        $concatArrays: [
                          '$$value',
                          [{
                            status: '$$this.status',
                            count: 1,
                            amount: '$$this.amount'
                          }]
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    ]);
    
    res.json(summary[0] || {
      totalSales: 0,
      totalItems: 0,
      avgSale: 0,
      byStatus: [],
      byPaymentStatus: []
    });
  } catch (error) {
    console.error('Error getting sales summary:', error);
    res.status(500).json({ message: 'Error getting sales summary' });
  }
});

module.exports = router;
