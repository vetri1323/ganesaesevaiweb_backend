console.log('Carousel route file is being loaded...');

import express from 'express';
import Carousel from '../models/Carousel.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

console.log('Carousel model:', Carousel ? 'Loaded successfully' : 'Failed to load');

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const router = express.Router();

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../public/uploads/carousel');
    // Create directory if it doesn't exist
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'carousel-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|gif/;
    const mimetype = filetypes.test(file.mimetype);
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    
    if (mimetype && extname) {
      return cb(null, true);
    }
    cb(new Error('Only image files are allowed!'));
  },
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

// Get all carousel items
router.get('/', async (req, res) => {
  try {
    const carouselItems = await Carousel.find().sort({ displayOrder: 1 });
    // Convert file paths to URLs
    const itemsWithUrls = carouselItems.map(item => ({
      ...item._doc,
      imageUrl: item.image ? `/uploads/carousel/${path.basename(item.image)}` : null
    }));
    res.json(itemsWithUrls);
  } catch (error) {
    console.error('Error fetching carousel items:', error);
    res.status(500).json({ 
      error: 'Server error',
      details: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// Get active carousel items for frontend
router.get('/active', async (req, res) => {
  try {
    const carouselItems = await Carousel.find({ isActive: true })
      .sort({ displayOrder: 1 })
      .select('title description image buttonText buttonLink');
    
    // Convert file paths to URLs
    const itemsWithUrls = carouselItems.map(item => ({
      ...item._doc,
      imageUrl: item.image ? `/uploads/carousel/${path.basename(item.image)}` : null
    }));
    
    res.json(itemsWithUrls);
  } catch (error) {
    console.error('Error fetching active carousel items:', error);
    res.status(500).json({ 
      error: 'Server error',
      details: error.message
    });
  }
});

// Create new carousel item
router.post('/', upload.single('image'), async (req, res) => {
  try {
    const { title, description, buttonText, buttonLink, isActive, displayOrder } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ error: 'Image is required' });
    }

    const newCarousel = new Carousel({
      title,
      description,
      image: req.file.filename,
      buttonText: buttonText || 'Learn More',
      buttonLink: buttonLink || '#',
      isActive: isActive !== undefined ? isActive : true,
      displayOrder: displayOrder || 0
    });

    const savedCarousel = await newCarousel.save();
    
    // Return the saved item with the image URL
    const responseItem = {
      ...savedCarousel._doc,
      imageUrl: `/uploads/carousel/${savedCarousel.image}`
    };
    
    res.status(201).json(responseItem);
  } catch (error) {
    console.error('Error creating carousel item:', error);
    
    // Clean up uploaded file if there was an error
    if (req.file) {
      const filePath = path.join(__dirname, '../public/uploads/carousel', req.file.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    
    res.status(500).json({ 
      error: 'Error creating carousel item',
      details: error.message
    });
  }
});

// Update carousel item
router.put('/:id', upload.single('image'), async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, buttonText, buttonLink, isActive, displayOrder } = req.body;
    
    const updateData = {
      title,
      description,
      buttonText: buttonText || 'Learn More',
      buttonLink: buttonLink || '#',
      isActive: isActive !== undefined ? isActive : true,
      displayOrder: displayOrder || 0
    };
    
    // If a new image is uploaded, update the image field and delete the old image
    if (req.file) {
      // Get the existing carousel item to delete the old image
      const existingItem = await Carousel.findById(id);
      if (existingItem && existingItem.image) {
        const oldImagePath = path.join(__dirname, '../public/uploads/carousel', existingItem.image);
        if (fs.existsSync(oldImagePath)) {
          fs.unlinkSync(oldImagePath);
        }
      }
      updateData.image = req.file.filename;
    }
    
    const updatedCarousel = await Carousel.findByIdAndUpdate(
      id,
      { $set: updateData },
      { new: true, runValidators: true }
    );
    
    if (!updatedCarousel) {
      return res.status(404).json({ error: 'Carousel item not found' });
    }
    
    // Return the updated item with the image URL
    const responseItem = {
      ...updatedCarousel._doc,
      imageUrl: `/uploads/carousel/${updatedCarousel.image}`
    };
    
    res.json(responseItem);
  } catch (error) {
    console.error('Error updating carousel item:', error);
    
    // Clean up uploaded file if there was an error
    if (req.file) {
      const filePath = path.join(__dirname, '../public/uploads/carousel', req.file.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    
    res.status(500).json({ 
      error: 'Error updating carousel item',
      details: error.message
    });
  }
});

// Delete carousel item
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    // Get the carousel item to delete its image
    const carouselItem = await Carousel.findById(id);
    if (!carouselItem) {
      return res.status(404).json({ error: 'Carousel item not found' });
    }
    
    // Delete the image file
    if (carouselItem.image) {
      const imagePath = path.join(__dirname, '../public/uploads/carousel', carouselItem.image);
      if (fs.existsSync(imagePath)) {
        fs.unlinkSync(imagePath);
      }
    }
    
    // Delete the carousel item from the database
    await Carousel.findByIdAndDelete(id);
    
    res.json({ message: 'Carousel item deleted successfully' });
  } catch (error) {
    console.error('Error deleting carousel item:', error);
    res.status(500).json({ 
      error: 'Error deleting carousel item',
      details: error.message
    });
  }
});

// Update display order of multiple carousel items
router.put('/update-order', async (req, res) => {
  try {
    const { items } = req.body;
    
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }
    
    const bulkOps = items.map(item => ({
      updateOne: {
        filter: { _id: item.id },
        update: { $set: { displayOrder: item.displayOrder } }
      }
    }));
    
    await Carousel.bulkWrite(bulkOps);
    
    res.json({ message: 'Display order updated successfully' });
  } catch (error) {
    console.error('Error updating display order:', error);
    res.status(500).json({ 
      error: 'Error updating display order',
      details: error.message
    });
  }
});

export default router;
