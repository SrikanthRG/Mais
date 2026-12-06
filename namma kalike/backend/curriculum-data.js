(function (root) {
  root.NammaCurriculumData = {
    bachelor: {
      IM: [
        ['Programming Fundamentals', 'Mathematics I', 'Computer Systems', 'Digital Logic', 'Introduction to Informatics'],
        ['Object-Oriented Programming', 'Mathematics II', 'Data Structures', 'Computer Networks', 'Database Systems'],
        ['Algorithms', 'Operating Systems', 'Web Development', 'Software Engineering', 'Probability and Statistics'],
        ['Artificial Intelligence', 'Computer Architecture', 'Advanced Database Systems', 'Java Programming', 'Human-Computer Interaction'],
        ['Machine Learning', 'Cybersecurity', 'Mobile Application Development', 'Cloud Computing', 'Distributed Systems'],
        ['Software Testing', 'Information Systems', 'Data Mining', 'Project Management', 'Bachelor’s Thesis']
      ],
      MC: [
        ['Engineering Mathematics I', 'Engineering Physics', 'Engineering Drawing', 'Introduction to Mechanics', 'Materials Science'],
        ['Engineering Mathematics II', 'Statics', 'Thermodynamics', 'Technical Mechanics', 'Computer-Aided Design'],
        ['Dynamics', 'Fluid Mechanics', 'Strength of Materials', 'Manufacturing Technology', 'Electrical Engineering'],
        ['Machine Design', 'Heat Transfer', 'Control Systems', 'Mechanical Measurements', 'Applied Mechanics'],
        ['Finite Element Analysis', 'Industrial Automation', 'Hydraulics and Pneumatics', 'Production Engineering', 'Mechanical Vibrations'],
        ['Robotics Fundamentals', 'Advanced Machine Design', 'Maintenance Engineering', 'Engineering Project Management', 'Bachelor’s Thesis']
      ],
      AU: [
        ['Engineering Mathematics I', 'Engineering Physics', 'Introduction to Automotive Engineering', 'Engineering Drawing', 'Materials Science'],
        ['Automotive Engines', 'Thermodynamics', 'Vehicle Components', 'Electrical Engineering', 'Computer-Aided Design'],
        ['Internal Combustion Engines', 'Vehicle Dynamics', 'Automotive Electronics', 'Fluid Mechanics', 'Manufacturing Technology'],
        ['Vehicle Transmission Systems', 'Automotive Chassis Design', 'Vehicle Safety Systems', 'Automotive Electrical Systems', 'Fuel Injection Systems'],
        ['Hybrid and Electric Vehicles', 'Automotive Diagnostics', 'Vehicle Maintenance', 'Automotive Control Systems', 'Emission Control Technology'],
        ['Autonomous Vehicles', 'Advanced Automotive Engineering', 'Vehicle Testing and Simulation', 'Automotive Project Management', 'Bachelor’s Thesis']
      ],
      EC: [
        ['Principles of Economics', 'Mathematics for Economics', 'Introduction to Management', 'Business Communication', 'Accounting I'],
        ['Microeconomics', 'Macroeconomics', 'Business Statistics', 'Financial Accounting', 'Business Law'],
        ['Marketing Management', 'Managerial Economics', 'Financial Management', 'Econometrics', 'Organizational Behaviour'],
        ['International Economics', 'Human Resource Management', 'Cost Accounting', 'Business Research Methods', 'Operations Management'],
        ['Corporate Finance', 'Strategic Management', 'International Business', 'Taxation', 'Entrepreneurship'],
        ['Investment Analysis', 'Business Analytics', 'Project Management', 'Economic Policy', 'Bachelor’s Thesis']
      ]
    },
    master: {
      IM: [
        ['Advanced Algorithms', 'Advanced Software Engineering', 'Big Data Analytics', 'Advanced Artificial Intelligence', 'Research Methodology'],
        ['Deep Learning', 'Cloud Architecture', 'Advanced Cybersecurity', 'Distributed Computing', 'Data Science'],
        ['Natural Language Processing', 'Computer Vision', 'Blockchain Technology', 'Software Architecture', 'Master’s Research Project'],
        ['Advanced Machine Learning', 'Enterprise Information Systems', 'IT Project Management', 'Emerging Technologies', 'Master’s Thesis']
      ],
      MC: [
        ['Advanced Engineering Mechanics', 'Computational Fluid Dynamics', 'Advanced Thermodynamics', 'Advanced Machine Design', 'Research Methodology'],
        ['Advanced Finite Element Analysis', 'Structural Optimization', 'Advanced Robotics', 'Computational Mechanics', 'Control Engineering'],
        ['Mechatronic Systems', 'Advanced Manufacturing Processes', 'Mechanical System Simulation', 'Industrial Automation', 'Master’s Research Project'],
        ['Advanced Materials Engineering', 'Sustainable Mechanical Design', 'Smart Manufacturing', 'Engineering Management', 'Master’s Thesis']
      ],
      AU: [
        ['Advanced Vehicle Dynamics', 'Electric Vehicle Technology', 'Advanced Automotive Electronics', 'Vehicle Simulation', 'Research Methodology'],
        ['Autonomous Driving Systems', 'Battery Management Systems', 'Advanced Powertrain Engineering', 'Automotive Safety Engineering', 'Hybrid Vehicle Technology'],
        ['Intelligent Transportation Systems', 'Automotive Software Engineering', 'Advanced Vehicle Diagnostics', 'Vehicle Aerodynamics', 'Master’s Research Project'],
        ['Connected Vehicles', 'Sustainable Automotive Technologies', 'Advanced Driver Assistance Systems', 'Automotive Industry Management', 'Master’s Thesis']
      ],
      EC: [
        ['Advanced Microeconomics', 'Advanced Macroeconomics', 'Econometric Modelling', 'International Financial Markets', 'Research Methodology'],
        ['Strategic Financial Management', 'Global Economic Policy', 'Advanced Business Analytics', 'International Trade Theory', 'Corporate Governance'],
        ['Investment and Portfolio Management', 'Behavioural Economics', 'Digital Economy', 'Risk Management', 'Master’s Research Project'],
        ['Development Economics', 'Sustainable Business Management', 'Financial Econometrics', 'Strategic Economic Analysis', 'Master’s Thesis']
      ]
    }
  };
  const electiveCatalog = {
    bachelor: {
      IM: [
        'Artificial Intelligence', 'Machine Learning', 'Data Science', 'Cybersecurity Fundamentals', 'Cloud Computing',
        'Mobile Application Development', 'Web Application Development', 'Internet of Things (IoT)', 'Blockchain Technology', 'Computer Graphics',
        'Game Development', 'Big Data Analytics', 'Database Administration', 'Computer Networks', 'Software Testing',
        'DevOps Fundamentals', 'Human-Computer Interaction', 'Robotics Programming', 'Natural Language Processing', 'Digital Image Processing'
      ],
      MC: [
        'Advanced Engineering Materials', 'Computer-Aided Design (CAD)', 'Finite Element Analysis', 'Fluid Mechanics Applications', 'Renewable Energy Systems',
        'Robotics and Automation', 'Mechanical Vibrations', 'Thermodynamics Applications', 'Industrial Hydraulics', 'Pneumatic Systems',
        'Manufacturing Technology', 'Welding Technology', 'Machine Tool Design', 'Mechatronics', 'Industrial Maintenance',
        'Heat Transfer Applications', 'Material Testing', '3D Printing Technology', 'Industrial Safety Engineering', 'Engineering Metrology'
      ],
      AU: [
        'Electric Vehicle Technology', 'Hybrid Vehicle Systems', 'Automotive Electronics', 'Vehicle Dynamics', 'Internal Combustion Engines',
        'Automotive Transmission Systems', 'Vehicle Safety Engineering', 'Automotive Aerodynamics', 'Automotive Diagnostics', 'Advanced Brake Systems',
        'Automotive Air Conditioning', 'Autonomous Vehicle Technology', 'Automotive Manufacturing', 'Vehicle Emission Control', 'Automotive Materials',
        'Alternative Fuels', 'Automotive Embedded Systems', 'Chassis Design', 'Automotive Maintenance', 'Vehicle Testing and Inspection'
      ],
      EC: [
        'International Economics', 'Business Management', 'Financial Management', 'Marketing Management', 'Human Resource Management',
        'Entrepreneurship', 'Digital Marketing', 'International Trade', 'Business Analytics', 'Investment Analysis',
        'Banking and Finance', 'Managerial Economics', 'Corporate Finance', 'Taxation', 'Accounting Information Systems',
        'Project Management', 'Supply Chain Management', 'E-Commerce', 'Risk Management', 'Business Law'
      ]
    },
    master: {
      IM: [
        'Advanced Artificial Intelligence', 'Deep Learning', 'Advanced Machine Learning', 'Distributed Computing', 'Advanced Cybersecurity',
        'Quantum Computing', 'Advanced Cloud Architecture', 'Computer Vision', 'Advanced Data Mining', 'Natural Language Understanding',
        'Advanced Software Architecture', 'High Performance Computing', 'Autonomous Systems', 'Advanced Robotics', 'Cryptography and Network Security',
        'Big Data Engineering', 'Advanced Blockchain Applications', 'Intelligent Information Systems', 'Neural Network Optimization', 'Research Methods in Computer Science'
      ],
      MC: [
        'Advanced Computational Mechanics', 'Advanced Finite Element Methods', 'Computational Fluid Dynamics', 'Advanced Thermodynamic Systems', 'Smart Manufacturing Systems',
        'Advanced Mechatronics', 'Structural Optimization', 'Advanced Material Science', 'Industrial Robotics', 'Advanced Control Engineering',
        'Renewable Energy Engineering', 'Fracture Mechanics', 'Advanced Heat Transfer', 'Tribology and Lubrication', 'Smart Materials and Structures',
        'Advanced Machine Design', 'Sustainable Manufacturing', 'Computational Materials Engineering', 'Industrial Automation Systems', 'Research and Development in Mechanical Engineering'
      ],
      AU: [
        'Advanced Electric Vehicle Engineering', 'Battery Management Systems', 'Autonomous Driving Systems', 'Advanced Vehicle Dynamics', 'Automotive Control Systems',
        'Advanced Hybrid Powertrains', 'Vehicle Simulation and Modelling', 'Automotive Artificial Intelligence', 'Advanced Automotive Electronics', 'Hydrogen Fuel Cell Vehicles',
        'Advanced Engine Design', 'Vehicle Aerodynamics and CFD', 'Automotive Safety and Crash Analysis', 'Advanced Automotive Diagnostics', 'Lightweight Vehicle Structures',
        'Connected Vehicle Technology', 'Automotive Embedded Software', 'Sustainable Automotive Engineering', 'Advanced Vehicle Emission Technologies', 'Automotive Research and Development'
      ],
      EC: [
        'Advanced Macroeconomic Analysis', 'Advanced Microeconomic Theory', 'Econometrics', 'Financial Risk Modelling', 'International Financial Markets',
        'Strategic Financial Management', 'Behavioural Economics', 'Development Economics', 'Advanced Business Analytics', 'Investment Portfolio Management',
        'International Business Strategy', 'Digital Economy', 'Financial Technology (FinTech)', 'Corporate Governance', 'Advanced Econometric Modelling',
        'Monetary Policy', 'Sustainable Economics', 'Strategic Management', 'International Taxation', 'Economic Research Methods'
      ]
    }
  };
  Object.defineProperty(root.NammaCurriculumData, 'electives', {
    value: electiveCatalog,
    enumerable: false,
    configurable: true
  });
  root.NammaElectiveCatalog = electiveCatalog;
  if (typeof module !== 'undefined' && module.exports) module.exports = root.NammaCurriculumData;
})(typeof window !== 'undefined' ? window : globalThis);

